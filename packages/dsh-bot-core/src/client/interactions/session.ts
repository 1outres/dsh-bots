import type {
  BotAnswerRefusal,
  BotAnswerResult,
  BotInteractionAnswer,
  BotInteractionsSnapshot,
} from "../../shared/interactions"
import type { FailureKind } from "../failure-kind"
import { createStore, type Observable } from "../observable"
import type { BotInteractionsRemote, RemoteMount } from "../remote"
import { newRequestId } from "../request-id"
import { cardsOf, type InteractionCard } from "./view"

export type SessionInteractionsState =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly cards: readonly InteractionCard[] }
  | { readonly status: "failed"; readonly message: string }

export interface SessionInteractions extends Observable<SessionInteractionsState> {
  readonly sessionId: string
  answer(
    interactionId: string,
    answer: BotInteractionAnswer,
    onChecking?: () => void,
  ): Promise<BotAnswerResult>
  hold(interactionId: string): void
  dismiss(interactionId: string): void
  dispose(): void
}

export interface SessionInteractionsDeps {
  readonly mount: Promise<RemoteMount>
  readonly generation: Observable<object | undefined>
  readonly now: () => number
  readonly answerConfirmMs?: number
  readonly texts: {
    failure(kind: FailureKind): string
    refusal(reason: BotAnswerRefusal): string
    unconfirmed(): string
  }
}

const BASE_DELAY_MS = 1000
const MAX_DELAY_MS = 30_000
const ANSWER_CONFIRM_MS = 15_000
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

function pause(ms: number, generation: Observable<object | undefined>, since: object | undefined) {
  return new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer)
      off()
      resolve()
    }
    const timer = setTimeout(done, ms)
    const off = generation.subscribe(() => {
      const current = generation.getSnapshot()
      if (current !== undefined && current !== since) done()
    })
  })
}

const refusal = (message: string): BotAnswerResult => ({
  accepted: false,
  reason: "failed",
  message,
})

export function followSessionInteractions(
  deps: SessionInteractionsDeps,
  sessionId: string,
): SessionInteractions {
  const state = createStore<SessionInteractionsState>({ status: "loading" })
  const seen = new Set<string>()
  const dismissed = new Set<string>()
  let last: { readonly snapshot: BotInteractionsSnapshot; readonly receivedAt: number } | undefined
  let disposed = false
  let stop: (() => void) | undefined
  let face: BotInteractionsRemote | undefined
  const requests = new Map<string, { readonly signature: string; readonly requestId: string }>()

  const requestFor = (interactionId: string, signature: string): string => {
    const pending = requests.get(interactionId)
    if (pending?.signature === signature) return pending.requestId
    const requestId = newRequestId()
    requests.set(interactionId, { signature, requestId })
    return requestId
  }

  const publish = () => {
    if (last === undefined) return
    for (const { interaction } of last.snapshot.open) seen.add(interaction.id)
    state.set({
      status: "ready",
      cards: cardsOf(last.snapshot, { seen, dismissed }, last.receivedAt),
    })
  }

  const waitForAnswer = (interactionId: string): Promise<boolean> =>
    new Promise((resolve) => {
      let done = false
      let off: (() => void) | undefined
      const finish = (answered: boolean) => {
        if (done) return
        done = true
        clearTimeout(timer)
        off?.()
        resolve(answered)
      }
      const check = () => {
        const snapshot = last?.snapshot
        if (snapshot === undefined) return
        const closed = snapshot.closed.find((item) => item.interaction.id === interactionId)
        if (closed !== undefined) finish(closed.resolution.kind === "answered")
      }
      const timer = setTimeout(() => finish(false), deps.answerConfirmMs ?? ANSWER_CONFIRM_MS)
      off = state.subscribe(check)
      check()
    })

  const follow = async (remote: BotInteractionsRemote) => {
    let backoff = BASE_DELAY_MS
    while (!disposed) {
      const attempt = deps.generation.getSnapshot()
      let failure: string | undefined
      try {
        const handle = remote.watch(sessionId)
        stop = () => handle.dispose()
        for await (const snapshot of handle) {
          if (disposed) return
          backoff = BASE_DELAY_MS
          last = { snapshot, receivedAt: deps.now() }
          publish()
        }
      } catch (error) {
        failure = messageOf(error)
      } finally {
        stop = undefined
      }
      if (disposed) return
      if (last === undefined && failure !== undefined)
        state.set({ status: "failed", message: failure })
      await pause(backoff, deps.generation, attempt)
      backoff = Math.min(backoff * 2, MAX_DELAY_MS)
    }
  }

  void deps.mount.then((mounted) => {
    if (disposed) return
    if (mounted.status === "failed") {
      state.set({ status: "failed", message: mounted.error })
      return
    }
    face = mounted.remote.botInteractions
    return follow(face)
  })

  return {
    sessionId,
    getSnapshot: state.getSnapshot,
    subscribe: state.subscribe,
    async answer(interactionId, answer, onChecking) {
      if (face === undefined) return refusal(deps.texts.failure("connection"))
      const requestId = requestFor(interactionId, JSON.stringify(answer))
      dismissed.add(interactionId)
      const settleUnknown = async (): Promise<BotAnswerResult> => {
        dismissed.delete(interactionId)
        onChecking?.()
        if (await waitForAnswer(interactionId)) {
          requests.delete(interactionId)
          return { accepted: true }
        }
        return refusal(deps.texts.unconfirmed())
      }
      try {
        const result = await face.answer(sessionId, interactionId, answer, requestId)
        if (!result.ok) return await settleUnknown()
        requests.delete(interactionId)
        if (result.value.accepted) return result.value
        dismissed.delete(interactionId)
        return {
          accepted: false,
          reason: result.value.reason,
          message: deps.texts.refusal(result.value.reason),
        }
      } catch {
        return await settleUnknown()
      } finally {
        publish()
      }
    },
    hold(interactionId) {
      face?.hold(sessionId, interactionId).catch((error: unknown) => {
        console.warn(`bot-core: could not hold interaction "${interactionId}": ${messageOf(error)}`)
      })
    },
    dismiss(interactionId) {
      dismissed.add(interactionId)
      publish()
    },
    dispose() {
      disposed = true
      stop?.()
    },
  }
}
