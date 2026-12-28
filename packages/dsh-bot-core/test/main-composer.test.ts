import { describe, expect, it } from "vitest"
import { en, ja } from "../src/client/i18n"
import type { MainInputClient } from "../src/client/main-input/client"
import {
  EMPTY_DRAFT,
  hostProblem,
  sendableOf,
  uploadFailed,
  uploadStaged,
  withAttachments,
  withText,
} from "../src/client/main-input/draft"
import type { DraftRecord, DraftRecordStore } from "../src/client/main-input/draft-records"
import type { DraftTextStore } from "../src/client/main-input/draft-texts"
import {
  connectionFailureText,
  failureText,
  problemText,
} from "../src/client/main-input/failure-text"
import { keyIntent } from "../src/client/main-input/keys"
import { createMainComposerModel } from "../src/client/main-input/model"
import {
  actionsOf,
  availabilityOf,
  connectionLost,
  INITIAL_COMPOSER,
  sendDisabled,
  stateReceived,
} from "../src/client/main-input/state"
import {
  base64Of,
  type UploadSource,
  uploadAttachment,
  uploadChunkBytes,
} from "../src/client/main-input/uploads"
import { constant, createStore, type Observable } from "../src/client/observable"
import { RemoteCallError } from "../src/client/remote-feed"
import type { BotsState } from "../src/client/session-classification"
import { showsCurrentMain } from "../src/client/wiring/main-composer"
import type {
  MainInputFailure,
  MainInputState,
  MainInputSubmission,
} from "../src/shared/main-input"
import { translateWith } from "./support/client"

const KEY = {
  key: "Enter",
  shiftKey: false,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  isComposing: false,
  keyCode: 13,
  coarsePointer: false,
}

const STATE: MainInputState = {
  botId: "a",
  mainSessionId: "m1",
  activity: "idle",
  limits: { maxCount: 10, maxFileBytes: 100, maxMessageBytes: 200, chunkBytes: 4 },
}

const file = (name: string, text: string, type = "text/plain"): UploadSource => {
  const data = new TextEncoder().encode(text)
  return {
    name,
    type,
    size: data.byteLength,
    slice: (start, end) => ({ arrayBuffer: async () => data.slice(start, end).buffer }),
  }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

const tooLargeInHost: MainInputFailure = {
  code: "too-large",
  message: 'The file "n" (3 B) is larger than 2 B.',
  values: { name: "n", bytes: 3, limit: 2 },
}

describe("Main composer keys", () => {
  it("sends on a plain Enter only", () => {
    expect(keyIntent(KEY)).toBe("submit")
    expect(keyIntent({ ...KEY, shiftKey: true })).toBe("type")
    expect(keyIntent({ ...KEY, metaKey: true })).toBe("type")
    expect(keyIntent({ ...KEY, key: "a" })).toBe("type")
  })

  it("never sends the Enter that confirms an IME composition", () => {
    expect(keyIntent({ ...KEY, isComposing: true })).toBe("type")
    expect(keyIntent({ ...KEY, keyCode: 229 })).toBe("type")
  })

  it("lets Enter add a line on a touch device instead of sending", () => {
    expect(keyIntent({ ...KEY, coarsePointer: true })).toBe("type")
    expect(keyIntent({ ...KEY, coarsePointer: false })).toBe("submit")
  })
})

describe("Main composer draft", () => {
  const attachment = (key: string) => ({
    key,
    name: key,
    mediaType: "text/plain",
    bytes: 1,
    status: { kind: "uploading", sent: 0 } as const,
  })

  it("sends trimmed text, and attachments only once every one is staged", () => {
    expect(sendableOf(EMPTY_DRAFT)).toEqual({ ok: false, reason: "empty" })
    expect(sendableOf(withText(EMPTY_DRAFT, "  "))).toEqual({ ok: false, reason: "empty" })
    expect(sendableOf(withText(EMPTY_DRAFT, " hi "))).toEqual({
      ok: true,
      submission: { text: "hi", attachments: [] },
    })
    const draft = withAttachments(EMPTY_DRAFT, [attachment("x"), attachment("y")])
    expect(sendableOf(draft)).toEqual({ ok: false, reason: "uploading" })
    const staged = uploadStaged(uploadStaged(draft, "x", "s1"), "y", "s2")
    expect(sendableOf(staged)).toEqual({
      ok: true,
      submission: { text: "", attachments: ["s1", "s2"] },
    })
    expect(sendableOf(uploadFailed(staged, "y", hostProblem(tooLargeInHost)))).toEqual({
      ok: false,
      reason: "failed",
    })
    expect(sendableOf(uploadFailed(staged, "y", { kind: "connection" }))).toEqual({
      ok: false,
      reason: "failed",
    })
  })
})

describe("Main composer state", () => {
  it("offers Stop alone while the Main runs and the draft is empty", () => {
    const running = stateReceived(INITIAL_COMPOSER, { ...STATE, activity: "running" })
    expect(actionsOf(running, false)).toEqual({ primary: { kind: "stop", enabled: true } })
    expect(actionsOf({ ...running, stopping: true }, false)).toEqual({
      primary: { kind: "stop", enabled: false },
    })
  })

  it("keeps Stop beside Send while the Main runs and there is a draft", () => {
    const running = stateReceived(INITIAL_COMPOSER, { ...STATE, activity: "running" })
    const drafted = { ...running, draft: withText(EMPTY_DRAFT, "next") }
    expect(actionsOf(drafted, false)).toEqual({
      primary: { kind: "send", readiness: "ready" },
      stop: { enabled: true },
    })
    expect(actionsOf({ ...drafted, stopping: true }, false).stop).toEqual({ enabled: false })
    expect(actionsOf({ ...drafted, sending: true }, false)).toEqual({
      primary: { kind: "sending" },
      stop: { enabled: true },
    })
    const withFile = {
      ...running,
      draft: withAttachments(EMPTY_DRAFT, [
        { key: "x", name: "x", mediaType: "", bytes: 1, status: { kind: "uploading", sent: 0 } },
      ]),
    }
    expect(actionsOf(withFile, false)).toEqual({
      primary: { kind: "send", readiness: "uploading" },
      stop: { enabled: true },
    })
  })

  it("has no Stop while the Main is idle", () => {
    const idle = stateReceived(INITIAL_COMPOSER, STATE)
    expect(actionsOf(idle, false)).toEqual({ primary: { kind: "send", readiness: "empty" } })
    expect(actionsOf({ ...idle, draft: withText(EMPTY_DRAFT, "x") }, true)).toEqual({
      primary: { kind: "send", readiness: "locked" },
    })
    expect(actionsOf({ ...idle, sending: true }, false)).toEqual({ primary: { kind: "sending" } })
  })

  it("keeps Send pressable while a file uploads or fails, so a press can explain", () => {
    const idle = stateReceived(INITIAL_COMPOSER, STATE)
    const uploading = {
      ...idle,
      draft: withAttachments(EMPTY_DRAFT, [
        { key: "x", name: "x", mediaType: "", bytes: 1, status: { kind: "uploading", sent: 0 } },
      ]),
    }
    expect(actionsOf(uploading, false)).toEqual({
      primary: { kind: "send", readiness: "uploading" },
    })
    const failed = {
      ...idle,
      draft: withAttachments(EMPTY_DRAFT, [
        {
          key: "x",
          name: "x",
          mediaType: "",
          bytes: 1,
          status: { kind: "failed", problem: { kind: "connection" }, retryable: true } as const,
        },
      ]),
    }
    expect(actionsOf(failed, false)).toEqual({ primary: { kind: "send", readiness: "failed" } })
    expect(sendDisabled("ready")).toBe(false)
    expect(sendDisabled("uploading")).toBe(false)
    expect(sendDisabled("failed")).toBe(false)
    expect(sendDisabled("empty")).toBe(true)
    expect(sendDisabled("locked")).toBe(true)
  })

  it("is unavailable while connecting, without a Main, and after a failure", () => {
    expect(availabilityOf(INITIAL_COMPOSER)).toEqual({ kind: "unavailable", reason: "connecting" })
    const { mainSessionId: _, ...noMain } = STATE
    expect(availabilityOf(stateReceived(INITIAL_COMPOSER, noMain))).toEqual({
      kind: "unavailable",
      reason: "no-main",
    })
    const ready = stateReceived(INITIAL_COMPOSER, STATE)
    expect(connectionLost(ready, "x").connection).toEqual({ status: "reconnecting", state: STATE })
    expect(availabilityOf(connectionLost(INITIAL_COMPOSER, "gone"))).toEqual({
      kind: "unavailable",
      reason: "failed",
    })
  })
})

describe("Main composer failure text", () => {
  const english = translateWith(en)
  const japanese = translateWith(ja)

  it("builds the reason from the code and its values, not from the Host's message", () => {
    const tooLarge: MainInputFailure = {
      code: "too-large",
      message: 'The file "big.bin" (143 MiB) is larger than 25 MiB.',
      values: { name: "big.bin", bytes: 143 * 1024 * 1024, limit: 25 * 1024 * 1024 },
    }
    expect(failureText(english, tooLarge)).toBe("big.bin is 143 MiB, over the 25 MiB limit.")
    expect(failureText(english, tooLarge)).not.toContain("larger than")
    expect(
      failureText(english, {
        code: "too-large-total",
        message: "The images together are larger than 25 MiB.",
        values: { bytes: 40 * 1024 * 1024, limit: 25 * 1024 * 1024 },
      }),
    ).toBe("The files are 40 MiB together, over the 25 MiB limit.")
  })

  it("says how many files fit and which file could not be read", () => {
    expect(
      failureText(english, {
        code: "too-many-attachments",
        message: "At most 10 attachments fit in one message.",
        values: { limit: 10 },
      }),
    ).toBe("You can attach up to 10 files.")
    expect(
      failureText(english, {
        code: "too-many-images",
        message: "At most 4 images fit in one message.",
        values: { limit: 4 },
      }),
    ).toBe("You can attach up to 4 images.")
    expect(
      failureText(english, {
        code: "unreadable",
        message: '"x.pdf" could not be read: EBUSY',
        values: { name: "x.pdf" },
      }),
    ).toBe("x.pdf could not be read.")
    expect(
      failureText(english, {
        code: "incomplete-attachment",
        message: '"x.pdf" has not finished uploading.',
        values: { name: "x.pdf" },
      }),
    ).toBe("x.pdf has not finished uploading.")
  })

  it("speaks the user's language and keeps plain codes short", () => {
    expect(
      failureText(japanese, {
        code: "too-large",
        message: "The file ... is larger than 25 MiB.",
        values: { name: "big.bin", bytes: 143 * 1024 * 1024, limit: 25 * 1024 * 1024 },
      }),
    ).toBe("big.bin は 143 MiB で、上限の 25 MiB を超えています。")
    expect(
      failureText(japanese, {
        code: "rejected",
        message: "Model does not support image input.",
        values: {},
      }),
    ).toBe("ボットがメッセージを受け取れませんでした。もう一度試してください。")
  })

  it("says the bot's VM is being updated, or shows the preset's problem", () => {
    const updating: MainInputFailure = {
      code: "vm-updating",
      message: "The bot's VM is being updated. Send the message again when it is done.",
      values: {},
    }
    expect(failureText(english, updating)).toBe(
      "The bot's VM is being updated. Send the message again when it is done.",
    )
    expect(failureText(japanese, updating)).toBe(
      "ボットの VM を更新しています。完了してからもう一度送ってください。",
    )
    const problem = "the bot's environment could not be prepared: VM unreachable"
    const unavailable: MainInputFailure = {
      code: "preset-unavailable",
      message: problem,
      values: { problem },
    }
    expect(failureText(english, unavailable)).toBe(
      `The bot's Agent preset is not ready: ${problem}`,
    )
    expect(failureText(japanese, unavailable)).toBe(
      `ボットのエージェントプリセットの準備ができていません: ${problem}`,
    )
  })

  it("says a lost connection in one short sentence", () => {
    expect(connectionFailureText(english)).toBe("The connection failed. Try again.")
    expect(problemText(english, { kind: "connection" })).toBe("The connection failed. Try again.")
    expect(problemText(english, hostProblem(tooLargeInHost))).toBe("n is 3 B, over the 2 B limit.")
  })
})

describe("Main composer uploads", () => {
  it("encodes bytes as base64", () => {
    expect(base64Of(new TextEncoder().encode("hello"))).toBe("aGVsbG8=")
  })

  it("stages a file and sends it in chunks of the Host's size, in order", async () => {
    const appended: [number, string][] = []
    const progress: number[] = []
    const outcome = await uploadAttachment(
      {
        stage: async (_botId, request) => {
          expect(request).toEqual({
            draft: "d1",
            name: "n.txt",
            mediaType: "text/plain",
            bytes: 10,
          })
          return { staged: true, attachmentId: "s1" }
        },
        append: async (_botId, _id, offset, data) => {
          appended.push([offset, atob(data)])
          return { appended: true, received: offset + atob(data).length, complete: false }
        },
        discard: async () => true,
      },
      {
        botId: "a",
        draft: "d1",
        file: file("n.txt", "0123456789"),
        chunkBytes: 4,
        signal: new AbortController().signal,
        progress: (sent) => progress.push(sent),
      },
    )
    expect(outcome).toEqual({ ok: true, attachmentId: "s1" })
    expect(appended).toEqual([
      [0, "0123"],
      [4, "4567"],
      [8, "89"],
    ])
    expect(progress).toEqual([4, 8, 10])
  })

  it("discards a staged file the Host refused part of", async () => {
    const discarded: string[] = []
    const outcome = await uploadAttachment(
      {
        stage: async () => ({ staged: true, attachmentId: "s1" }),
        append: async () => ({ appended: false, failure: tooLargeInHost }),
        discard: async (_botId, id) => {
          discarded.push(id)
          return true
        },
      },
      {
        botId: "a",
        draft: "d1",
        file: file("n", "abc"),
        chunkBytes: 4,
        signal: new AbortController().signal,
        progress: () => {},
      },
    )
    expect(outcome).toEqual({ ok: false, failure: tooLargeInHost })
    expect(discarded).toEqual(["s1"])
  })

  it("keeps the upload's own error when the cleanup cannot reach the Host", async () => {
    const outcome = uploadAttachment(
      {
        stage: async () => ({ staged: true, attachmentId: "s1" }),
        append: async () => {
          throw new Error("Failed to fetch")
        },
        discard: async () => {
          throw new Error("client api: botMainInput/discard failed: Failed to fetch")
        },
      },
      {
        botId: "a",
        draft: "d1",
        file: file("n", "abc"),
        chunkBytes: 4,
        signal: new AbortController().signal,
        progress: () => {},
      },
    )
    await expect(outcome).rejects.toThrow("Failed to fetch")
  })

  it("cuts a file into enough pieces that its progress moves while it uploads", () => {
    expect(uploadChunkBytes(202 * 1024, 512 * 1024)).toBe(16 * 1024)
    expect(uploadChunkBytes(1024 * 1024, 512 * 1024)).toBe(32 * 1024)
    expect(uploadChunkBytes(25 * 1024 * 1024, 512 * 1024)).toBe(512 * 1024)
    expect(uploadChunkBytes(10, 4)).toBe(4)
  })
})

function fakeClient() {
  const sent: MainInputSubmission[] = []
  const discarded: string[] = []
  const stopped: string[] = []
  let stage = 0
  let answer: MainInputFailure | undefined
  const stageFailures: (MainInputFailure | "network")[] = []
  const staged: { draft: string; name: string }[] = []
  const states: ((state: MainInputState) => void)[] = []
  const losses: ((error: unknown) => void)[] = []
  let gate: Promise<void> | undefined
  let openGate: (() => void) | undefined
  const generation = createStore<object | undefined>({})
  const client: MainInputClient = {
    generation,
    async watch() {
      return () => {
        const queue: MainInputState[] = []
        let wake: ((state: MainInputState) => void) | undefined
        let fail: ((error: unknown) => void) | undefined
        states.push((state) => {
          if (wake === undefined) {
            queue.push(state)
            return
          }
          const resolve = wake
          wake = undefined
          resolve(state)
        })
        losses.push((error) => fail?.(error))
        return {
          dispose() {},
          async *[Symbol.asyncIterator]() {
            for (;;) {
              const next = queue.shift()
              if (next !== undefined) {
                yield next
                continue
              }
              yield await new Promise<MainInputState>((resolve, reject) => {
                wake = resolve
                fail = reject
              })
            }
          },
        }
      }
    },
    async stage(_botId, request) {
      staged.push({ draft: request.draft, name: request.name })
      if (gate !== undefined) await gate
      const failure = stageFailures.shift()
      if (failure === "network") throw new Error("offline")
      if (failure !== undefined) return { staged: false, failure }
      return { staged: true, attachmentId: `s${++stage}` }
    },
    append: async (_botId, _id, offset, data) => ({
      appended: true,
      received: offset + atob(data).length,
      complete: true,
    }),
    async discard(_botId, id) {
      discarded.push(id)
      return true
    },
    async send(_botId, submission) {
      sent.push(submission)
      return answer === undefined
        ? { sent: true, sessionId: "m1", mode: "queue" }
        : { sent: false, failure: answer }
    },
    async stop(botId) {
      stopped.push(botId)
      return { ok: true, outcome: "stopped" }
    },
    async readPending() {
      return { ok: true }
    },
    async discardPending() {
      return { ok: true }
    },
  }
  return {
    client,
    sent,
    discarded,
    stopped,
    staged,
    failStage: (failure: MainInputFailure | "network") => {
      stageFailures.push(failure)
    },
    refuse: (failure: MainInputFailure) => {
      answer = failure
    },
    push: (state: MainInputState) => {
      for (const push of states) push(state)
    },
    lose: () => {
      for (const loss of losses) loss(new Error("offline"))
    },
    reconnect: () => {
      generation.set({})
    },
    holdStage: () => {
      gate = new Promise<void>((resolve) => {
        openGate = resolve
      })
    },
    releaseStage: () => {
      gate = undefined
      openGate?.()
    },
  }
}

const enTexts = translateWith(en)

const TEXTS = {
  notReady: () => "not ready",
  uploading: () => "uploading",
  failedAttachment: () => "failed",
  restoredDropped: () => "attachments dropped",
  waitingConnection: () => "waiting for connection",
  unconfirmedStop: () => "Could not confirm that the turn stopped. Stop it again.",
  failure: (failure: MainInputFailure) => failureText(enTexts, failure),
}
const PREVIEWS = { create: () => undefined, revoke: () => {} }
const NO_DRAFTS: DraftTextStore = { textOf: () => "", save: () => {} }
const NO_RECORDS: DraftRecordStore = { recordOf: () => undefined, save: () => {} }
const NO_SEEN = constant<ReadonlySet<string>>(new Set())
const noSeen = () => NO_SEEN

const open = async (
  drafts: DraftTextStore = NO_DRAFTS,
  options: {
    readonly records?: DraftRecordStore
    readonly seen?: Observable<ReadonlySet<string>>
    readonly timeouts?: {
      readonly sendMs: number
      readonly sendConfirmMs: number
      readonly stopMs: number
      readonly stopConfirmMs: number
    }
  } = {},
) => {
  const fake = fakeClient()
  let drafted = 0
  const model = createMainComposerModel(
    {
      client: fake.client,
      texts: TEXTS,
      previews: PREVIEWS,
      drafts,
      records: options.records ?? NO_RECORDS,
      seenRequestIds: () => options.seen ?? NO_SEEN,
      ...(options.timeouts === undefined ? {} : { timeouts: options.timeouts }),
      newDraftId: () => `d${++drafted}`,
    },
    "a",
  )
  model.subscribe(() => {})
  await settle()
  fake.push(STATE)
  await settle()
  return { fake, model }
}

const only = (model: ReturnType<typeof createMainComposerModel>) => {
  const [attachment] = model.getSnapshot().draft.attachments
  if (attachment === undefined) throw new Error("no attachment")
  return attachment
}

describe("Main composer model", () => {
  it("keeps the draft while nobody watches, and sends it with its staged files", async () => {
    const fake = fakeClient()
    const model = createMainComposerModel(
      {
        client: fake.client,
        texts: TEXTS,
        previews: PREVIEWS,
        drafts: NO_DRAFTS,
        records: NO_RECORDS,
        seenRequestIds: noSeen,
        newDraftId: () => "d1",
      },
      "a",
    )
    const off = model.subscribe(() => {})
    await settle()
    fake.push(STATE)
    await settle()
    model.setText("hello")
    model.addFiles([file("n.txt", "abc")])
    await settle()
    await settle()
    off()
    expect(model.getSnapshot().draft.text).toBe("hello")
    expect(model.getSnapshot().draft.attachments[0]?.status).toEqual({
      kind: "ready",
      attachmentId: "s1",
    })
    model.subscribe(() => {})
    await settle()
    fake.push(STATE)
    await settle()
    expect(await model.send()).toBe(true)
    expect(fake.sent).toEqual([{ requestId: "d1", text: "hello", attachments: ["s1"] }])
    expect(model.getSnapshot().draft).toEqual(EMPTY_DRAFT)
  })

  it("clears the waiting-for-connection notice once the connection returns", async () => {
    const fake = fakeClient()
    const model = createMainComposerModel(
      {
        client: fake.client,
        texts: TEXTS,
        previews: PREVIEWS,
        drafts: NO_DRAFTS,
        records: NO_RECORDS,
        seenRequestIds: noSeen,
        newDraftId: () => "d1",
      },
      "a",
    )
    model.subscribe(() => {})
    await settle()
    model.setText("x")
    expect(await model.send()).toBe(false)
    expect(model.getSnapshot().notice).toBe("waiting for connection")
    fake.push(STATE)
    await settle()
    expect(model.getSnapshot().notice).toBeUndefined()
  })

  it("clears the waiting-for-connection notice after the stream reconnects", async () => {
    const { fake, model } = await open()
    model.setText("x")
    fake.lose()
    await settle()
    expect(await model.send()).toBe(false)
    expect(model.getSnapshot().notice).toBe("waiting for connection")
    fake.reconnect()
    await settle()
    fake.push(STATE)
    await settle()
    expect(model.getSnapshot().notice).toBeUndefined()
  })

  it("keeps a notice that is not about the connection when the connection returns", async () => {
    const fake = fakeClient()
    const records: DraftRecordStore = {
      recordOf: () => ({
        requestId: "saved-id",
        attachments: [{ key: "a1", name: "n.txt", mediaType: "text/plain", bytes: 3 }],
      }),
      save: () => {},
    }
    const model = createMainComposerModel(
      {
        client: fake.client,
        texts: TEXTS,
        previews: PREVIEWS,
        drafts: NO_DRAFTS,
        records,
        seenRequestIds: noSeen,
        newDraftId: () => "fresh",
      },
      "a",
    )
    model.subscribe(() => {})
    await settle()
    fake.push(STATE)
    await settle()
    expect(model.getSnapshot().notice).toBe("attachments dropped")
  })

  it("keeps the draft and shows why when the Host refuses it", async () => {
    const { fake, model } = await open()
    fake.refuse({ code: "rejected", message: "refused", values: {} })
    model.setText("x")
    expect(await model.send()).toBe(false)
    expect(model.getSnapshot()).toMatchObject({
      notice: "The bot did not take the message. Try again.",
      sending: false,
    })
    expect(model.getSnapshot().draft.text).toBe("x")
    model.setText("xy")
    expect(model.getSnapshot().notice).toBeUndefined()
  })

  it("keeps the draft and says the bot's VM is being updated", async () => {
    const { fake, model } = await open()
    fake.refuse({
      code: "vm-updating",
      message: "The bot's VM is being updated. Send the message again when it is done.",
      values: {},
    })
    model.setText("x")
    expect(await model.send()).toBe(false)
    expect(model.getSnapshot()).toMatchObject({
      notice: "The bot's VM is being updated. Send the message again when it is done.",
      sending: false,
    })
    expect(model.getSnapshot().draft.text).toBe("x")
  })

  it("keeps the draft and checks whether the send arrived when its connection throws", async () => {
    const { fake, model } = await open()
    fake.client.send = async () => {
      throw new Error("Failed to fetch")
    }
    model.setText("x")
    expect(await model.send()).toBe(false)
    expect(model.getSnapshot()).toMatchObject({
      sendCheck: { kind: "confirming", requestId: "d1" },
      sending: false,
    })
    expect(model.getSnapshot().notice).toBeUndefined()
    expect(model.getSnapshot().draft.text).toBe("x")
  })

  it("discards a removed staged file and refuses files before the Host answers", async () => {
    const fake = fakeClient()
    const model = createMainComposerModel(
      {
        client: fake.client,
        texts: TEXTS,
        previews: PREVIEWS,
        drafts: NO_DRAFTS,
        records: NO_RECORDS,
        seenRequestIds: noSeen,
        newDraftId: () => "d1",
      },
      "a",
    )
    model.subscribe(() => {})
    model.addFiles([file("early", "a")])
    expect(model.getSnapshot()).toMatchObject({ notice: "not ready", draft: EMPTY_DRAFT })
    await settle()
    fake.push(STATE)
    await settle()
    model.addFiles([file("n", "a")])
    await settle()
    await settle()
    const [attachment] = model.getSnapshot().draft.attachments
    model.removeAttachment(attachment?.key ?? "")
    expect(fake.discarded).toEqual(["s1"])
    expect(model.getSnapshot().draft.attachments).toEqual([])
  })

  it("stops the running turn", async () => {
    const { fake, model } = await open()
    model.stop()
    await settle()
    expect(fake.stopped).toEqual(["a"])
    expect(model.getSnapshot().stopping).toBe(false)
  })

  it("explains why it does not send while a file uploads or has failed", async () => {
    const { fake, model } = await open()
    fake.holdStage()
    model.addFiles([file("n.txt", "abc")])
    expect(await model.send()).toBe(false)
    expect(model.getSnapshot().notice).toBe("uploading")
    fake.releaseStage()
    await settle()
    await settle()
    expect(only(model).status).toEqual({ kind: "ready", attachmentId: "s1" })

    fake.failStage({ code: "save-failed", message: "The files could not be saved.", values: {} })
    model.addFiles([file("m.txt", "abc")])
    await settle()
    await settle()
    expect(await model.send()).toBe(false)
    expect(model.getSnapshot().notice).toBe("failed")
  })
})

describe("Main composer failed attachments", () => {
  it("keeps the Host's failure and its code, and tries again into the same draft", async () => {
    const { fake, model } = await open()
    fake.failStage({
      code: "environment-unavailable",
      message: "The bot's environment cannot take files right now.",
      values: {},
    })
    model.addFiles([file("n.txt", "abc")])
    await settle()
    await settle()
    expect(only(model).status).toEqual({
      kind: "failed",
      problem: {
        kind: "host",
        failure: {
          code: "environment-unavailable",
          message: "The bot's environment cannot take files right now.",
          values: {},
        },
      },
      retryable: true,
    })
    model.retryAttachment(only(model).key)
    expect(only(model).status).toEqual({ kind: "uploading", sent: 0 })
    await settle()
    await settle()
    expect(only(model).status).toEqual({ kind: "ready", attachmentId: "s1" })
    expect(fake.staged).toEqual([
      { draft: "d1", name: "n.txt" },
      { draft: "d1", name: "n.txt" },
    ])
  })

  it("treats an unconfirmed upload as something to try again", async () => {
    const { fake, model } = await open()
    fake.failStage("network")
    model.addFiles([file("n.txt", "abc")])
    await settle()
    await settle()
    expect(only(model).status).toEqual({
      kind: "failed",
      problem: { kind: "unknown" },
      retryable: true,
    })
    fake.lose()
    await settle()
    expect(model.getSnapshot().connection).toMatchObject({ status: "reconnecting" })
    model.retryAttachment(only(model).key)
    expect(only(model).status).toEqual({ kind: "uploading", sent: 0 })
    await settle()
    await settle()
    expect(only(model).status).toEqual({ kind: "ready", attachmentId: "s1" })
  })

  it("calls an upload failure a connection problem while the connection is known to be lost", async () => {
    const { fake, model } = await open()
    fake.lose()
    await settle()
    fake.failStage("network")
    model.addFiles([file("n.txt", "abc")])
    await settle()
    await settle()
    expect(only(model).status).toEqual({
      kind: "failed",
      problem: { kind: "connection" },
      retryable: true,
    })
  })

  it("does not retry a file over the limits", async () => {
    const { fake, model } = await open()
    fake.failStage(tooLargeInHost)
    model.addFiles([file("n.txt", "abc")])
    await settle()
    await settle()
    const failed = only(model)
    expect(failed.status).toMatchObject({ kind: "failed", retryable: false })
    model.retryAttachment(failed.key)
    await settle()
    expect(fake.staged).toHaveLength(1)
    expect(only(model).status.kind).toBe("failed")
  })

  it("discards the staged data of a file removed while it uploads", async () => {
    const { fake, model } = await open()
    fake.holdStage()
    model.addFiles([file("n.txt", "abc")])
    const key = only(model).key
    model.removeAttachment(key)
    fake.releaseStage()
    await settle()
    await settle()
    expect(fake.discarded).toEqual(["s1"])
    expect(model.getSnapshot().draft.attachments).toEqual([])
  })
})

describe("Main composer draft text", () => {
  it("starts from the saved text, saves what is typed, and forgets it once sent", async () => {
    const saved: [string, string][] = []
    const drafts: DraftTextStore = {
      textOf: (botId) => (botId === "a" ? "from last time" : ""),
      save: (botId, text) => saved.push([botId, text]),
    }
    const { model } = await open(drafts)
    expect(model.getSnapshot().draft.text).toBe("from last time")
    model.setText("from last time, more")
    expect(saved).toEqual([["a", "from last time, more"]])
    expect(await model.send()).toBe(true)
    expect(saved.at(-1)).toEqual(["a", ""])
  })

  it("keeps the saved text when the Host refuses the message", async () => {
    const saved: [string, string][] = []
    const fake = fakeClient()
    const model = createMainComposerModel(
      {
        client: fake.client,
        texts: TEXTS,
        previews: PREVIEWS,
        drafts: { textOf: () => "", save: (botId, text) => saved.push([botId, text]) },
        records: NO_RECORDS,
        seenRequestIds: noSeen,
        newDraftId: () => "d1",
      },
      "a",
    )
    model.subscribe(() => {})
    await settle()
    fake.push(STATE)
    await settle()
    fake.refuse({ code: "rejected", message: "refused", values: {} })
    model.setText("x")
    expect(await model.send()).toBe(false)
    expect(saved).toEqual([["a", "x"]])
  })
})

describe("Main composer seat", () => {
  const bots: BotsState = {
    status: "ready",
    snapshot: { bots: [{ id: "a", mainSessionId: "m1" }], pending: [] } as never,
  }
  it("is wanted only while the shown session is a bot's current Main", () => {
    expect(showsCurrentMain({ kind: "session", sessionId: "m1" }, bots)).toBe(true)
    expect(showsCurrentMain({ kind: "session", sessionId: "s1" }, bots)).toBe(false)
    expect(showsCurrentMain({ kind: "none" }, bots)).toBe(false)
    expect(showsCurrentMain({ kind: "session", sessionId: "m1" }, { status: "loading" })).toBe(
      false,
    )
  })
})

describe("Main composer sends by request id", () => {
  it("reuses one id while a send is not confirmed, and clears the draft when the timeline shows it", async () => {
    const seen = createStore<ReadonlySet<string>>(new Set())
    const { fake, model } = await open(NO_DRAFTS, { seen })
    const attempts: MainInputSubmission[] = []
    fake.client.send = async (_botId, submission) => {
      attempts.push(submission)
      throw new RemoteCallError(
        "gateway/internal",
        "client api: botMainInput/send failed: Failed to fetch",
      )
    }
    model.setText("x")
    expect(await model.send()).toBe(false)
    expect(await model.send()).toBe(false)
    expect(attempts.map((submission) => submission.requestId)).toEqual(["d1", "d1"])
    expect(model.getSnapshot().sendCheck).toEqual({ kind: "confirming", requestId: "d1" })
    expect(model.getSnapshot().notice).toBeUndefined()
    expect(model.getSnapshot().draft.text).toBe("x")
    seen.set(new Set(["d1"]))
    await settle()
    expect(model.getSnapshot().draft).toEqual(EMPTY_DRAFT)
    expect(model.getSnapshot().sendCheck).toBeUndefined()
    expect(model.getSnapshot().notice).toBeUndefined()
  })

  it("says it cannot confirm an unanswered send after the check time", async () => {
    const { fake, model } = await open(NO_DRAFTS, {
      timeouts: { sendMs: 5, sendConfirmMs: 10, stopMs: 1000, stopConfirmMs: 1000 },
    })
    fake.client.send = async () => {
      throw new RemoteCallError(
        "gateway/internal",
        "client api: botMainInput/send failed: Failed to fetch",
      )
    }
    model.setText("x")
    expect(await model.send()).toBe(false)
    await new Promise((resolve) => setTimeout(resolve, 40))
    expect(model.getSnapshot().sendCheck).toEqual({ kind: "unconfirmed", requestId: "d1" })
    expect(model.getSnapshot().notice).toBeUndefined()
    expect(model.getSnapshot().draft.text).toBe("x")
  })

  it("keeps the draft's request id after a refusal, so the same draft can be sent again", async () => {
    const { fake, model } = await open()
    const attempts: MainInputSubmission[] = []
    let calls = 0
    fake.client.send = async (_botId, submission) => {
      attempts.push(submission)
      calls += 1
      return calls === 1
        ? {
            sent: false,
            failure: {
              code: "incomplete-attachment",
              message: "n.txt has not finished uploading.",
              values: { name: "n.txt" },
            },
          }
        : { sent: true, sessionId: "m1", mode: "queue" }
    }
    model.setText("x")
    expect(await model.send()).toBe(false)
    expect(model.getSnapshot().draft.text).toBe("x")
    expect(await model.send()).toBe(true)
    expect(attempts.map((submission) => submission.requestId)).toEqual(["d1", "d1"])
    expect(model.getSnapshot().draft).toEqual(EMPTY_DRAFT)
  })

  it("gives an edited draft a new id after an unknown send, so an old message cannot confirm it", async () => {
    const seen = createStore<ReadonlySet<string>>(new Set())
    const { fake, model } = await open(NO_DRAFTS, { seen })
    const attempts: string[] = []
    fake.client.send = async (_botId, submission) => {
      attempts.push(submission.requestId)
      throw new RemoteCallError(
        "gateway/internal",
        "client api: botMainInput/send failed: Failed to fetch",
      )
    }
    model.setText("A")
    expect(await model.send()).toBe(false)
    model.setText("B")
    expect(await model.send()).toBe(false)
    expect(attempts).toEqual(["d1", "d2"])
    seen.set(new Set(["d1"]))
    await settle()
    expect(model.getSnapshot().draft.text).toBe("B")
    expect(model.getSnapshot().sendCheck).toEqual({ kind: "confirming", requestId: "d2" })
    seen.set(new Set(["d1", "d2"]))
    await settle()
    expect(model.getSnapshot().draft).toEqual(EMPTY_DRAFT)
    expect(model.getSnapshot().sendCheck).toBeUndefined()
  })

  it("gives an edited draft a new id after the Host refuses the send", async () => {
    const { fake, model } = await open()
    const attempts: string[] = []
    fake.client.send = async (_botId, submission) => {
      attempts.push(submission.requestId)
      return {
        sent: false,
        failure: { code: "rejected", message: "refused", values: {} },
      }
    }
    model.setText("A")
    expect(await model.send()).toBe(false)
    model.setText("B")
    expect(await model.send()).toBe(false)
    expect(attempts).toEqual(["d1", "d2"])
  })

  it("gives a new id when attachments change after a send attempt", async () => {
    const { fake, model } = await open()
    const attempts: string[] = []
    fake.client.send = async (_botId, submission) => {
      attempts.push(submission.requestId)
      return {
        sent: false,
        failure: { code: "rejected", message: "refused", values: {} },
      }
    }
    model.setText("A")
    expect(await model.send()).toBe(false)
    model.addFiles([file("n.txt", "abc")])
    await settle()
    await settle()
    expect(await model.send()).toBe(false)
    model.removeAttachment(only(model).key)
    expect(await model.send()).toBe(false)
    expect(attempts).toEqual(["d1", "d2", "d3"])
  })
})

describe("Main composer stops by watching the turn", () => {
  it("does not call a stop failed when the turn becomes idle after the connection failed", async () => {
    const { fake, model } = await open()
    fake.push({ ...STATE, activity: "running" })
    await settle()
    fake.client.stop = async () => {
      throw new RemoteCallError(
        "gateway/internal",
        "client api: botMainInput/stop failed: Failed to fetch",
      )
    }
    model.stop()
    await settle()
    expect(model.getSnapshot().stopping).toBe(false)
    expect(model.getSnapshot().stopCheck).toBe("confirming")
    expect(model.getSnapshot().notice).toBeUndefined()
    fake.push({ ...STATE, activity: "idle" })
    await settle()
    expect(model.getSnapshot().stopCheck).toBeUndefined()
    expect(model.getSnapshot().notice).toBeUndefined()
  })

  it("says it cannot confirm a stop after the check time while the turn still runs", async () => {
    const { fake, model } = await open(NO_DRAFTS, {
      timeouts: { sendMs: 1000, sendConfirmMs: 1000, stopMs: 1000, stopConfirmMs: 10 },
    })
    fake.push({ ...STATE, activity: "running" })
    await settle()
    fake.client.stop = async () => {
      throw new RemoteCallError(
        "gateway/internal",
        "client api: botMainInput/stop failed: Failed to fetch",
      )
    }
    model.stop()
    await new Promise((resolve) => setTimeout(resolve, 40))
    expect(model.getSnapshot().stopCheck).toBeUndefined()
    expect(model.getSnapshot().notice).toBe(
      "Could not confirm that the turn stopped. Stop it again.",
    )
  })

  it("clears a stop failure when the turn stops after all", async () => {
    const { fake, model } = await open()
    fake.push({ ...STATE, activity: "running" })
    await settle()
    fake.client.stop = async () => ({
      ok: false,
      failure: { code: "stop-failed", message: "the command failed", values: {} },
    })
    model.stop()
    await settle()
    expect(model.getSnapshot().notice).toBe("The turn could not be stopped. Try again.")
    fake.push({ ...STATE, activity: "idle" })
    await settle()
    expect(model.getSnapshot().notice).toBeUndefined()
  })
})

describe("Main composer keeps uploaded attachments", () => {
  it("restores staged attachments, drops the lost ones and gives a new id because the content changed", async () => {
    const saved: (DraftRecord | undefined)[] = []
    const records: DraftRecordStore = {
      recordOf: () => ({
        requestId: "saved-id",
        text: "hello",
        attachments: [
          { key: "a1", name: "done.png", mediaType: "image/png", bytes: 2, attachmentId: "s1" },
          { key: "a2", name: "busy.png", mediaType: "image/png", bytes: 2 },
        ],
      }),
      save: (_botId, record) => saved.push(record),
    }
    const fake = fakeClient()
    const model = createMainComposerModel(
      {
        client: fake.client,
        texts: TEXTS,
        previews: PREVIEWS,
        drafts: { textOf: () => "hello", save: () => {} },
        records,
        seenRequestIds: noSeen,
        newDraftId: () => "fresh",
      },
      "a",
    )
    expect(model.getSnapshot().draft).toEqual({
      text: "hello",
      attachments: [
        {
          key: "a1",
          name: "done.png",
          mediaType: "image/png",
          bytes: 2,
          status: { kind: "ready", attachmentId: "s1" },
        },
      ],
    })
    expect(model.getSnapshot().notice).toBe("attachments dropped")
    expect(saved).toEqual([
      {
        requestId: "fresh",
        text: "hello",
        attachments: [
          { key: "a1", name: "done.png", mediaType: "image/png", bytes: 2, attachmentId: "s1" },
        ],
      },
    ])
    model.subscribe(() => {})
    await settle()
    fake.push(STATE)
    await settle()
    expect(await model.send()).toBe(true)
    expect(fake.sent).toEqual([{ requestId: "fresh", text: "hello", attachments: ["s1"] }])
  })

  it("keeps the saved request id when the restored text and attachments match", async () => {
    const records: DraftRecordStore = {
      recordOf: () => ({
        requestId: "saved-id",
        text: "hello",
        attachments: [
          { key: "a1", name: "done.png", mediaType: "image/png", bytes: 2, attachmentId: "s1" },
        ],
      }),
      save: () => {},
    }
    const fake = fakeClient()
    const model = createMainComposerModel(
      {
        client: fake.client,
        texts: TEXTS,
        previews: PREVIEWS,
        drafts: { textOf: () => "hello", save: () => {} },
        records,
        seenRequestIds: noSeen,
        newDraftId: () => "fresh",
      },
      "a",
    )
    model.subscribe(() => {})
    await settle()
    fake.push(STATE)
    await settle()
    expect(await model.send()).toBe(true)
    expect(fake.sent).toEqual([{ requestId: "saved-id", text: "hello", attachments: ["s1"] }])
  })

  it("gives a new id when the restored text does not match the saved content", async () => {
    const saved: (DraftRecord | undefined)[] = []
    const records: DraftRecordStore = {
      recordOf: () => ({ requestId: "saved-id", text: "old", attachments: [] }),
      save: (_botId, record) => saved.push(record),
    }
    const fake = fakeClient()
    const model = createMainComposerModel(
      {
        client: fake.client,
        texts: TEXTS,
        previews: PREVIEWS,
        drafts: { textOf: () => "new", save: () => {} },
        records,
        seenRequestIds: noSeen,
        newDraftId: () => "fresh",
      },
      "a",
    )
    expect(saved.at(-1)).toEqual({ requestId: "fresh", text: "new", attachments: [] })
    model.subscribe(() => {})
    await settle()
    fake.push(STATE)
    await settle()
    expect(await model.send()).toBe(true)
    expect(fake.sent).toEqual([{ requestId: "fresh", text: "new", attachments: [] }])
  })

  it("gives a new id to a record from an older build that has no saved text", async () => {
    const records: DraftRecordStore = {
      recordOf: () => ({ requestId: "saved-id", attachments: [] }),
      save: () => {},
    }
    const fake = fakeClient()
    const model = createMainComposerModel(
      {
        client: fake.client,
        texts: TEXTS,
        previews: PREVIEWS,
        drafts: { textOf: () => "hello", save: () => {} },
        records,
        seenRequestIds: noSeen,
        newDraftId: () => "fresh",
      },
      "a",
    )
    model.subscribe(() => {})
    await settle()
    fake.push(STATE)
    await settle()
    expect(await model.send()).toBe(true)
    expect(fake.sent).toEqual([{ requestId: "fresh", text: "hello", attachments: [] }])
  })

  it("saves a staged attachment with the draft so a reload can restore it", async () => {
    const saved: (DraftRecord | undefined)[] = []
    const records: DraftRecordStore = {
      recordOf: () => undefined,
      save: (_botId, record) => saved.push(record),
    }
    const { model } = await open(NO_DRAFTS, { records })
    model.addFiles([file("n.txt", "abc")])
    await settle()
    await settle()
    expect(saved.at(-1)).toEqual({
      requestId: "d1",
      text: "",
      attachments: [
        {
          key: "a1",
          name: "n.txt",
          mediaType: "text/plain",
          bytes: 3,
          attachmentId: "s1",
        },
      ],
    })
  })
})
