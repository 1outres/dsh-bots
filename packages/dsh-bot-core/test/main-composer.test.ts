import { describe, expect, it } from "vitest"
import type { MainInputClient } from "../src/client/main-input/client"
import {
  EMPTY_DRAFT,
  sendableOf,
  uploadFailed,
  uploadStaged,
  withAttachments,
  withText,
} from "../src/client/main-input/draft"
import type { DraftTextStore } from "../src/client/main-input/draft-texts"
import { keyIntent } from "../src/client/main-input/keys"
import { createMainComposerModel } from "../src/client/main-input/model"
import {
  actionsOf,
  availabilityOf,
  connectionLost,
  INITIAL_COMPOSER,
  stateReceived,
} from "../src/client/main-input/state"
import { base64Of, type UploadSource, uploadAttachment } from "../src/client/main-input/uploads"
import { createStore } from "../src/client/observable"
import type { BotsState } from "../src/client/session-classification"
import { showsCurrentMain } from "../src/client/wiring/main-composer"
import type {
  MainInputFailureCode,
  MainInputState,
  MainInputSubmission,
} from "../src/shared/main-input"

const KEY = {
  key: "Enter",
  shiftKey: false,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  isComposing: false,
  keyCode: 13,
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
    expect(sendableOf(uploadFailed(staged, "y", { message: "no", retryable: false }))).toEqual({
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
      primary: { kind: "send", enabled: true },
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
      primary: { kind: "send", enabled: false },
      stop: { enabled: true },
    })
  })

  it("has no Stop while the Main is idle", () => {
    const idle = stateReceived(INITIAL_COMPOSER, STATE)
    expect(actionsOf(idle, false)).toEqual({ primary: { kind: "send", enabled: false } })
    expect(actionsOf({ ...idle, draft: withText(EMPTY_DRAFT, "x") }, true)).toEqual({
      primary: { kind: "send", enabled: false },
    })
    expect(actionsOf({ ...idle, sending: true }, false)).toEqual({ primary: { kind: "sending" } })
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
        append: async () => ({ appended: false, failure: { code: "too-large", message: "big" } }),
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
    expect(outcome).toEqual({ ok: false, failure: { code: "too-large", message: "big" } })
    expect(discarded).toEqual(["s1"])
  })
})

function fakeClient() {
  const sent: MainInputSubmission[] = []
  const discarded: string[] = []
  const stopped: string[] = []
  let stage = 0
  let answer: "sent" | "refused" = "sent"
  const stageFailures: (MainInputFailureCode | "network")[] = []
  const staged: { draft: string; name: string }[] = []
  const states: ((state: MainInputState) => void)[] = []
  const client: MainInputClient = {
    generation: createStore<object | undefined>({}),
    async watch() {
      return () => {
        const queue: MainInputState[] = []
        let wake: (() => void) | undefined
        states.push((state) => {
          queue.push(state)
          wake?.()
        })
        return {
          dispose() {},
          async *[Symbol.asyncIterator]() {
            for (;;) {
              const next = queue.shift()
              if (next !== undefined) {
                yield next
                continue
              }
              await new Promise<void>((resolve) => {
                wake = resolve
              })
            }
          },
        }
      }
    },
    async stage(_botId, request) {
      staged.push({ draft: request.draft, name: request.name })
      const failure = stageFailures.shift()
      if (failure === "network") throw new Error("offline")
      if (failure !== undefined) {
        return { staged: false, failure: { code: failure, message: `refused: ${failure}` } }
      }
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
      return answer === "sent"
        ? { sent: true, sessionId: "m1", mode: "queue" }
        : { sent: false, failure: { code: "rejected", message: "refused" } }
    },
    async stop(botId) {
      stopped.push(botId)
      return { ok: true, outcome: "stopped" }
    },
  }
  return {
    client,
    sent,
    discarded,
    stopped,
    staged,
    failStage: (failure: MainInputFailureCode | "network") => {
      stageFailures.push(failure)
    },
    push: (state: MainInputState) => {
      for (const push of states) push(state)
    },
    refuse: () => {
      answer = "refused"
    },
  }
}

const TEXTS = {
  notReady: () => "not ready",
  uploading: () => "uploading",
  failedAttachment: () => "failed",
}
const PREVIEWS = { create: () => undefined, revoke: () => {} }
const NO_DRAFTS: DraftTextStore = { textOf: () => "", save: () => {} }

describe("Main composer model", () => {
  it("keeps the draft while nobody watches, and sends it with its staged files", async () => {
    const fake = fakeClient()
    const model = createMainComposerModel(
      {
        client: fake.client,
        texts: TEXTS,
        previews: PREVIEWS,
        drafts: NO_DRAFTS,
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
    expect(fake.sent).toEqual([{ text: "hello", attachments: ["s1"] }])
    expect(model.getSnapshot().draft).toEqual(EMPTY_DRAFT)
  })

  it("keeps the draft and shows why when the Host refuses it", async () => {
    const fake = fakeClient()
    const model = createMainComposerModel(
      {
        client: fake.client,
        texts: TEXTS,
        previews: PREVIEWS,
        drafts: NO_DRAFTS,
        newDraftId: () => "d1",
      },
      "a",
    )
    model.subscribe(() => {})
    await settle()
    fake.push(STATE)
    await settle()
    fake.refuse()
    model.setText("x")
    expect(await model.send()).toBe(false)
    expect(model.getSnapshot()).toMatchObject({ notice: "refused", sending: false })
    expect(model.getSnapshot().draft.text).toBe("x")
    model.setText("xy")
    expect(model.getSnapshot().notice).toBeUndefined()
  })

  it("discards a removed staged file and refuses files before the Host answers", async () => {
    const fake = fakeClient()
    const model = createMainComposerModel(
      {
        client: fake.client,
        texts: TEXTS,
        previews: PREVIEWS,
        drafts: NO_DRAFTS,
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
    const fake = fakeClient()
    const model = createMainComposerModel(
      {
        client: fake.client,
        texts: TEXTS,
        previews: PREVIEWS,
        drafts: NO_DRAFTS,
        newDraftId: () => "d1",
      },
      "a",
    )
    model.stop()
    await settle()
    expect(fake.stopped).toEqual(["a"])
    expect(model.getSnapshot().stopping).toBe(false)
  })
})

describe("Main composer failed attachments", () => {
  const open = async (drafts: DraftTextStore = NO_DRAFTS) => {
    const fake = fakeClient()
    let drafted = 0
    const model = createMainComposerModel(
      {
        client: fake.client,
        texts: TEXTS,
        previews: PREVIEWS,
        drafts,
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

  it("keeps the Host's reason and tries again into the same draft when it can help", async () => {
    const { fake, model } = await open()
    fake.failStage("environment-unavailable")
    model.addFiles([file("n.txt", "abc")])
    await settle()
    await settle()
    expect(only(model).status).toEqual({
      kind: "failed",
      message: "refused: environment-unavailable",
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

  it("treats a lost connection as something to retry", async () => {
    const { fake, model } = await open()
    fake.failStage("network")
    model.addFiles([file("n.txt", "abc")])
    await settle()
    await settle()
    expect(only(model).status).toEqual({ kind: "failed", message: "offline", retryable: true })
  })

  it("does not retry a file over the limits", async () => {
    const { fake, model } = await open()
    fake.failStage("too-large")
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

  it("asks to wait while the bot cannot take files, and leaves the file failed", async () => {
    const { fake, model } = await open()
    fake.failStage("save-failed")
    model.addFiles([file("n.txt", "abc")])
    await settle()
    await settle()
    const { mainSessionId: _, ...noMain } = STATE
    fake.push(noMain)
    await settle()
    model.retryAttachment(only(model).key)
    expect(model.getSnapshot().notice).toBe("not ready")
    expect(only(model).status.kind).toBe("failed")
  })
})

describe("Main composer draft text", () => {
  it("starts from the saved text, saves what is typed, and forgets it once sent", async () => {
    const saved: [string, string][] = []
    const drafts: DraftTextStore = {
      textOf: (botId) => (botId === "a" ? "from last time" : ""),
      save: (botId, text) => saved.push([botId, text]),
    }
    const fake = fakeClient()
    const model = createMainComposerModel(
      {
        client: fake.client,
        texts: TEXTS,
        previews: PREVIEWS,
        drafts,
        newDraftId: () => "d1",
      },
      "a",
    )
    expect(model.getSnapshot().draft.text).toBe("from last time")
    model.subscribe(() => {})
    await settle()
    fake.push(STATE)
    await settle()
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
        newDraftId: () => "d1",
      },
      "a",
    )
    model.subscribe(() => {})
    await settle()
    fake.push(STATE)
    await settle()
    fake.refuse()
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
