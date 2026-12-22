import type { MainInputFailure } from "../../shared/main-input"
import { followStream } from "../approvals/follow"
import { failureKindOf } from "../failure-kind"
import { createStore, type Observable } from "../observable"
import { messageOf } from "../remote-feed"
import type { MainInputClient } from "./client"
import {
  type DraftAttachment,
  EMPTY_DRAFT,
  hostProblem,
  type MainDraft,
  sendableOf,
  uploadFailed,
  uploadProgressed,
  uploadRestarted,
  uploadStaged,
  withAttachments,
  withoutAttachment,
  withText,
} from "./draft"
import type { DraftRecordStore, StoredDraftAttachment } from "./draft-records"
import type { DraftTextStore } from "./draft-texts"
import {
  availabilityOf,
  type ComposerState,
  connectionLost,
  INITIAL_COMPOSER,
  inputStateOf,
  noticed,
  sendChecked,
  sendChecking,
  sendStarted,
  sendUnconfirmed,
  stateReceived,
  stopChecking,
  stopSettled,
  stopStarted,
  withoutNotice,
} from "./state"
import { type UploadSource, uploadAttachment } from "./uploads"

export interface MainComposerModel extends Observable<ComposerState> {
  readonly botId: string
  setText(text: string): void
  addFiles(files: readonly UploadSource[]): void
  removeAttachment(key: string): void
  retryAttachment(key: string): void
  send(): Promise<boolean>
  stop(): void
  dismissNotice(): void
}

export interface MainComposerTexts {
  notReady(): string
  uploading(): string
  failedAttachment(): string
  restoredDropped(): string
  waitingConnection(): string
  unconfirmedStop(): string
  failure(failure: MainInputFailure): string
}

export interface AttachmentPreviews {
  create(file: UploadSource): string | undefined
  revoke(url: string): void
}

export interface MainComposerTimeouts {
  readonly sendMs: number
  readonly sendConfirmMs: number
  readonly stopMs: number
  readonly stopConfirmMs: number
}

export const MAIN_COMPOSER_TIMEOUTS: MainComposerTimeouts = {
  sendMs: 15_000,
  sendConfirmMs: 30_000,
  stopMs: 20_000,
  stopConfirmMs: 30_000,
}

export interface MainComposerDeps {
  readonly newDraftId: () => string
  readonly client: MainInputClient
  readonly texts: MainComposerTexts
  readonly previews: AttachmentPreviews
  readonly drafts: DraftTextStore
  readonly records: DraftRecordStore
  readonly seenRequestIds: (botId: string) => Observable<ReadonlySet<string>>
  readonly timeouts?: MainComposerTimeouts
}

interface UploadAttempt {
  readonly controller: AbortController
}

interface SendAttempt {
  readonly requestId: string
}

const recordOfAttachment = (attachment: DraftAttachment): StoredDraftAttachment => ({
  key: attachment.key,
  name: attachment.name,
  mediaType: attachment.mediaType,
  bytes: attachment.bytes,
  ...(attachment.status.kind === "ready" ? { attachmentId: attachment.status.attachmentId } : {}),
})

const restoredAttachment = (stored: StoredDraftAttachment): DraftAttachment | undefined =>
  stored.attachmentId === undefined
    ? undefined
    : {
        key: stored.key,
        name: stored.name,
        mediaType: stored.mediaType,
        bytes: stored.bytes,
        status: { kind: "ready", attachmentId: stored.attachmentId },
      }

const keyNumber = (key: string): number => {
  const matched = /^a(\d+)$/.exec(key)
  return matched === null ? 0 : Number(matched[1])
}

export function createMainComposerModel(deps: MainComposerDeps, botId: string): MainComposerModel {
  const { client, texts, previews, drafts, records } = deps
  const timeouts = deps.timeouts ?? MAIN_COMPOSER_TIMEOUTS
  const stored = records.recordOf(botId)
  const currentText = drafts.textOf(botId)
  const restored: DraftAttachment[] = []
  let dropped = 0
  for (const entry of stored?.attachments ?? []) {
    const attachment = restoredAttachment(entry)
    if (attachment === undefined) dropped += 1
    else restored.push(attachment)
  }
  let keys = restored.reduce(
    (highest, attachment) => Math.max(highest, keyNumber(attachment.key)),
    0,
  )
  const restoredMatches = stored !== undefined && stored.text === currentText && dropped === 0
  let draftId = deps.newDraftId()
  let attempted = false
  if (restoredMatches && stored !== undefined) {
    draftId = stored.requestId
    attempted = true
  }
  const initialDraft: MainDraft = { text: currentText, attachments: restored }
  const store = createStore<ComposerState>({
    ...INITIAL_COMPOSER,
    draft: initialDraft,
    ...(dropped === 0 ? {} : { notice: texts.restoredDropped() }),
  })
  const saveRecord = (state: ComposerState) => {
    const hasContent = state.draft.text !== "" || state.draft.attachments.length > 0
    if (!hasContent) {
      records.save(botId, undefined)
      return
    }
    records.save(botId, {
      requestId: draftId,
      text: state.draft.text,
      attachments: state.draft.attachments.map(recordOfAttachment),
    })
  }
  const persistDraft = (state: ComposerState) => {
    drafts.save(botId, state.draft.text)
    saveRecord(state)
  }
  if (dropped > 0 || (stored !== undefined && !restoredMatches)) persistDraft(store.getSnapshot())
  const update = (change: (state: ComposerState) => ComposerState) => {
    store.set(change(store.getSnapshot()))
  }
  const commit = (change: (state: ComposerState) => ComposerState) => {
    const next = change(store.getSnapshot())
    store.set(next)
    persistDraft(next)
  }
  const uploads = new Map<string, UploadAttempt>()
  const sources = new Map<string, UploadSource>()
  let followers = 0
  let stopFollowing: (() => void) | undefined
  let opening = 0
  let activeSend: SendAttempt | undefined
  let sendTimer: ReturnType<typeof setTimeout> | undefined
  let confirmTimer: ReturnType<typeof setTimeout> | undefined
  let seenStop: (() => void) | undefined
  let stopSequence = 0
  let stopRequestTimer: ReturnType<typeof setTimeout> | undefined
  let stopConfirmTimer: ReturnType<typeof setTimeout> | undefined
  let stopCheckExpired = false
  let stopFailureNotice: string | undefined
  let waitingConnectionNotice: string | undefined

  const clearOwnStopFailure = (state: ComposerState): ComposerState =>
    stopFailureNotice !== undefined && state.notice === stopFailureNotice
      ? withoutNotice(state)
      : state

  const clearStopTimers = () => {
    clearTimeout(stopRequestTimer)
    clearTimeout(stopConfirmTimer)
    stopRequestTimer = undefined
    stopConfirmTimer = undefined
    stopCheckExpired = false
  }

  const settleStopSuccess = () => {
    stopSequence += 1
    clearStopTimers()
    stopFailureNotice = undefined
    update((state) => {
      if (!state.stopping && state.stopCheck === undefined) return state
      return clearOwnStopFailure(stopSettled(state))
    })
  }

  const failStop = (notice: string) => {
    clearStopTimers()
    stopFailureNotice = notice
    update((state) => noticed(stopSettled(state), notice))
  }

  const beginStopCheck = (token: number) => {
    if (token !== stopSequence) return
    if (store.getSnapshot().stopCheck === "confirming") return
    clearTimeout(stopRequestTimer)
    stopRequestTimer = undefined
    update((state) => (state.stopping ? stopChecking(state) : state))
    stopConfirmTimer = setTimeout(() => {
      if (token !== stopSequence) return
      const composer = store.getSnapshot()
      if (composer.stopCheck !== "confirming") return
      if (composer.connection.status !== "ready") {
        stopCheckExpired = true
        return
      }
      if (composer.connection.state.activity === "running") failStop(texts.unconfirmedStop())
      else settleStopSuccess()
    }, timeouts.stopConfirmMs)
  }

  const stopCheckAfterState = () => {
    const composer = store.getSnapshot()
    if (stopFailureNotice !== undefined && composer.connection.status === "ready") {
      if (composer.connection.state.activity !== "running") {
        const clear = stopFailureNotice
        stopFailureNotice = undefined
        update((state) => (state.notice === clear ? withoutNotice(state) : state))
      }
    }
    if (!composer.stopping && composer.stopCheck === undefined) return
    if (
      composer.connection.status === "ready" &&
      composer.connection.state.activity !== "running"
    ) {
      settleStopSuccess()
      return
    }
    if (
      stopCheckExpired &&
      composer.connection.status === "ready" &&
      composer.connection.state.activity === "running"
    ) {
      failStop(texts.unconfirmedStop())
    }
  }

  const clearSendTimers = () => {
    clearTimeout(sendTimer)
    clearTimeout(confirmTimer)
    sendTimer = undefined
    confirmTimer = undefined
  }

  const stopSeenWatch = () => {
    seenStop?.()
    seenStop = undefined
  }

  const succeedSend = (requestId: string) => {
    activeSend = undefined
    clearSendTimers()
    stopSeenWatch()
    const composer = store.getSnapshot()
    if (draftId !== requestId) {
      update((state) => withoutNotice(sendChecked(state)))
      return
    }
    for (const attachment of composer.draft.attachments) {
      if (attachment.preview !== undefined) previews.revoke(attachment.preview)
    }
    sources.clear()
    draftId = deps.newDraftId()
    attempted = false
    commit((state) => withoutNotice({ ...sendChecked(state), draft: EMPTY_DRAFT }))
  }

  const beginSeenWatch = (requestId: string) => {
    stopSeenWatch()
    if (followers === 0) return
    const seen = deps.seenRequestIds(botId)
    const check = () => {
      if (store.getSnapshot().sendCheck?.requestId !== requestId) return
      if (seen.getSnapshot().has(requestId)) succeedSend(requestId)
    }
    seenStop = seen.subscribe(check)
    check()
  }

  const beginSendCheck = (attempt: SendAttempt) => {
    if (store.getSnapshot().sendCheck?.requestId === attempt.requestId) return
    clearTimeout(sendTimer)
    sendTimer = undefined
    update((state) => sendChecking(state, attempt.requestId))
    clearTimeout(confirmTimer)
    confirmTimer = setTimeout(() => {
      if (store.getSnapshot().sendCheck?.requestId !== attempt.requestId) return
      update((state) => sendUnconfirmed(state, attempt.requestId))
    }, timeouts.sendConfirmMs)
    beginSeenWatch(attempt.requestId)
  }

  const rotateDraftIdIfAttempted = () => {
    if (!attempted) return
    draftId = deps.newDraftId()
    attempted = false
  }

  const failSend = (attempt: SendAttempt, notice: string) => {
    if (activeSend !== attempt) return
    activeSend = undefined
    clearSendTimers()
    stopSeenWatch()
    update((state) => noticed(sendChecked(state), notice))
  }

  const follow = () => {
    const attempt = ++opening
    void client.watch(botId).then(
      (open) => {
        if (attempt !== opening) return
        stopFollowing = followStream({
          generation: client.generation,
          open,
          item: (state) => {
            const waiting = waitingConnectionNotice
            waitingConnectionNotice = undefined
            update((composer) => {
              const received = stateReceived(composer, state)
              return waiting !== undefined && received.notice === waiting
                ? withoutNotice(received)
                : received
            })
            stopCheckAfterState()
          },
          lost: (message) => update((composer) => connectionLost(composer, message)),
        })
      },
      (error: unknown) => {
        if (attempt === opening) update((composer) => connectionLost(composer, messageOf(error)))
      },
    )
  }
  const unfollow = () => {
    opening += 1
    stopFollowing?.()
    stopFollowing = undefined
  }

  const upload = (key: string, file: UploadSource, chunkBytes: number) => {
    uploads.get(key)?.controller.abort()
    const attempt: UploadAttempt = { controller: new AbortController() }
    uploads.set(key, attempt)
    const current = () => uploads.get(key) === attempt
    uploadAttachment(client, {
      botId,
      draft: draftId,
      file,
      chunkBytes,
      signal: attempt.controller.signal,
      progress: (sent) =>
        update((composer) => ({ ...composer, draft: uploadProgressed(composer.draft, key, sent) })),
    }).then(
      (outcome) => {
        if (!current()) {
          if (outcome.ok) void client.discard(botId, outcome.attachmentId)
          return
        }
        uploads.delete(key)
        if (outcome.ok) sources.delete(key)
        commit((composer) => ({
          ...composer,
          draft: outcome.ok
            ? uploadStaged(composer.draft, key, outcome.attachmentId)
            : uploadFailed(composer.draft, key, hostProblem(outcome.failure)),
        }))
      },
      (error: unknown) => {
        if (!current()) return
        uploads.delete(key)
        commit((composer) => ({
          ...composer,
          draft: uploadFailed(composer.draft, key, {
            kind: failureKindOf(error, composer.connection.status !== "ready"),
          }),
        }))
      },
    )
  }

  return {
    botId,
    getSnapshot: store.getSnapshot,
    subscribe(listener) {
      const off = store.subscribe(listener)
      followers += 1
      if (followers === 1) {
        follow()
        const check = store.getSnapshot().sendCheck
        if (check !== undefined) beginSeenWatch(check.requestId)
      }
      return () => {
        off()
        followers -= 1
        if (followers === 0) {
          unfollow()
          stopSeenWatch()
        }
      }
    },
    setText(text) {
      if (store.getSnapshot().draft.text !== text) rotateDraftIdIfAttempted()
      commit((composer) => withoutNotice({ ...composer, draft: withText(composer.draft, text) }))
    },
    addFiles(files) {
      const state = inputStateOf(store.getSnapshot())
      if (state === undefined) {
        update((composer) => noticed(composer, texts.notReady()))
        return
      }
      if (files.length > 0) rotateDraftIdIfAttempted()
      const { chunkBytes } = state.limits
      const added = files.map((file) => {
        const preview = previews.create(file)
        return {
          file,
          attachment: {
            key: `a${++keys}`,
            name: file.name,
            mediaType: file.type,
            bytes: file.size,
            ...(preview === undefined ? {} : { preview }),
            status: { kind: "uploading", sent: 0 } as const,
          },
        }
      })
      commit((composer) =>
        withoutNotice({
          ...composer,
          draft: withAttachments(
            composer.draft,
            added.map((entry) => entry.attachment),
          ),
        }),
      )
      for (const { file, attachment } of added) {
        sources.set(attachment.key, file)
        upload(attachment.key, file, chunkBytes)
      }
    },
    retryAttachment(key) {
      const composer = store.getSnapshot()
      const attachment = composer.draft.attachments.find((entry) => entry.key === key)
      const file = sources.get(key)
      if (file === undefined || attachment?.status.kind !== "failed") return
      if (!attachment.status.retryable) return
      const state = inputStateOf(composer)
      if (state === undefined) {
        update((current) => noticed(current, texts.notReady()))
        return
      }
      commit((current) => withoutNotice({ ...current, draft: uploadRestarted(current.draft, key) }))
      upload(key, file, state.limits.chunkBytes)
    },
    removeAttachment(key) {
      const attachment = store.getSnapshot().draft.attachments.find((entry) => entry.key === key)
      if (attachment === undefined) return
      rotateDraftIdIfAttempted()
      uploads.get(key)?.controller.abort()
      uploads.delete(key)
      sources.delete(key)
      if (attachment.status.kind === "ready")
        void client.discard(botId, attachment.status.attachmentId)
      if (attachment.preview !== undefined) previews.revoke(attachment.preview)
      commit((composer) => ({ ...composer, draft: withoutAttachment(composer.draft, key) }))
    },
    async send() {
      const composer = store.getSnapshot()
      if (composer.sending) return false
      const availability = availabilityOf(composer)
      if (availability.kind !== "ready") {
        if (availability.kind === "unavailable" && availability.reason === "connecting") {
          const waiting = texts.waitingConnection()
          waitingConnectionNotice = waiting
          update((state) => noticed(state, waiting))
        }
        return false
      }
      const sendable = sendableOf(composer.draft)
      if (!sendable.ok) {
        if (sendable.reason === "uploading") update((state) => noticed(state, texts.uploading()))
        if (sendable.reason === "failed") {
          update((state) => noticed(state, texts.failedAttachment()))
        }
        return false
      }
      attempted = true
      const requestId = draftId
      saveRecord(composer)
      const attempt: SendAttempt = { requestId }
      activeSend = attempt
      clearSendTimers()
      stopSeenWatch()
      update(sendStarted)
      sendTimer = setTimeout(() => {
        if (activeSend === attempt) beginSendCheck(attempt)
      }, timeouts.sendMs)
      try {
        const result = await client.send(botId, { ...sendable.submission, requestId })
        if (activeSend !== attempt) return false
        if (result.sent) {
          succeedSend(requestId)
          return true
        }
        failSend(attempt, texts.failure(result.failure))
        return false
      } catch {
        if (activeSend !== attempt) return false
        beginSendCheck(attempt)
        return false
      }
    },
    stop() {
      const composer = store.getSnapshot()
      if (composer.stopping) return
      const token = ++stopSequence
      clearStopTimers()
      update(stopStarted)
      const requestId = deps.newDraftId()
      stopRequestTimer = setTimeout(() => {
        if (token !== stopSequence) return
        if (store.getSnapshot().stopping) beginStopCheck(token)
      }, timeouts.stopMs)
      client.stop(botId, requestId).then(
        (result) => {
          if (token !== stopSequence) return
          if (result.ok) {
            settleStopSuccess()
            return
          }
          failStop(texts.failure(result.failure))
        },
        () => {
          if (token !== stopSequence) return
          beginStopCheck(token)
        },
      )
    },
    dismissNotice() {
      update(withoutNotice)
    },
  }
}

export interface MainComposers {
  of(botId: string): MainComposerModel
}

export function createMainComposers(deps: MainComposerDeps): MainComposers {
  const models = new Map<string, MainComposerModel>()
  return {
    of(botId) {
      const existing = models.get(botId)
      if (existing !== undefined) return existing
      const model = createMainComposerModel(deps, botId)
      models.set(botId, model)
      return model
    },
  }
}
