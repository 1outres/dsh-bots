import { describe, expect, it } from "vitest"
import type { SessionLog } from "../src/host/conversations/history"
import { createMainView, type MainViewDeps } from "../src/host/main-view/panel"
import type { BotMainRecord } from "../src/host/registry"
import type { ConnectorActionView } from "../src/shared/approvals"
import type {
  MainAnswerAuthor,
  MainTimelineFrame,
  MainTimelineItem,
  MainUndelivered,
} from "../src/shared/main-view"
import { ANSWER, logBuilder } from "./support/main-view"

const ACTION: ConnectorActionView = {
  id: "action-1",
  botId: "bot",
  connector: { id: "mail", name: "Mail" },
  tool: "send",
  toolName: "mail_send",
  args: { to: "alice" },
  preview: { title: "Send the mail", fields: [] },
  createdAt: 10,
  expiresAt: 20,
  status: { state: "pending" },
}

const APPROVED: ConnectorActionView = {
  ...ACTION,
  status: {
    state: "approved",
    decision: { decision: "approve", origin: { kind: "web" }, at: 30 },
  },
}

const QUESTION_ARGS = { questions: [{ id: "when", question: "When?" }] }

const key = (sessionId: string, callId: string) => `${sessionId}\u0000${callId}`

function setup(
  init: {
    readonly logs?: Map<string, SessionLog>
    readonly mains?: BotMainRecord[]
    readonly actions?: ConnectorActionView[]
    readonly undelivered?: Map<string, readonly MainUndelivered[]>
    readonly firstUnread?: { readonly sessionId: string; readonly seq: number }
  } = {},
) {
  const mains = init.mains ?? [{ sessionId: "s" }]
  const logs = init.logs ?? new Map<string, SessionLog>()
  const records = new Set<() => void>()
  const actions = new Map((init.actions ?? []).map((action) => [action.id, action]))
  const actionListeners = new Set<(action: ConnectorActionView) => void>()
  const answers = new Map<string, MainAnswerAuthor>()
  const answerListeners = new Set<(sessionId: string, callId: string) => void>()
  const undelivered = new Map(init.undelivered ?? [])
  const undeliveredListeners = new Set<(botId: string) => void>()
  const deps: MainViewDeps = {
    mainsOf: (botId) => (botId === "bot" ? mains : undefined),
    read: async (sessionId) => logs.get(sessionId),
    readImage: async () => new Uint8Array([1, 2, 3]),
    encodeBase64: (data) => Buffer.from(data).toString("base64"),
    actions: {
      view: (actionId) => actions.get(actionId),
      subscribe(listener) {
        actionListeners.add(listener)
        return () => actionListeners.delete(listener)
      },
    },
    answers: {
      author: (sessionId, callId) => answers.get(key(sessionId, callId)),
      subscribe(listener) {
        answerListeners.add(listener)
        return () => answerListeners.delete(listener)
      },
    },
    undelivered: {
      unreached: (botId, replyId) => undelivered.get(key(botId, replyId)) ?? [],
      subscribe(listener) {
        undeliveredListeners.add(listener)
        return () => undeliveredListeners.delete(listener)
      },
    },
    firstUnread: () => init.firstUnread,
    subscribe(listener) {
      records.add(listener)
      return () => records.delete(listener)
    },
    signal: new AbortController().signal,
  }
  return {
    view: createMainView(deps),
    mains,
    logs,
    changed: () => {
      for (const listener of [...records]) listener()
    },
    changeAction(action: ConnectorActionView) {
      actions.set(action.id, action)
      for (const listener of [...actionListeners]) listener(action)
    },
    forgetAction(actionId: string) {
      actions.delete(actionId)
    },
    recordAnswer(sessionId: string, callId: string, author: MainAnswerAuthor) {
      answers.set(key(sessionId, callId), author)
      for (const listener of [...answerListeners]) listener(sessionId, callId)
    },
    recordUndelivered(botId: string, replyId: string, entries: readonly MainUndelivered[]) {
      undelivered.set(key(botId, replyId), entries)
      for (const listener of [...undeliveredListeners]) listener(botId)
    },
  }
}

async function started(view: ReturnType<typeof setup>["view"]) {
  const abort = new AbortController()
  const stream = view.watch("bot", undefined, abort.signal)[Symbol.asyncIterator]()
  const first = (await stream.next()).value as MainTimelineFrame
  if (first.kind !== "start") throw new Error("the first frame is not a start")
  return { stream, first, abort }
}

async function continued(
  view: ReturnType<typeof setup>["view"],
  cursor: { readonly sessionId: string; readonly seq: number },
) {
  const abort = new AbortController()
  const stream = view.watch("bot", cursor, abort.signal)[Symbol.asyncIterator]()
  const first = (await stream.next()).value as MainTimelineFrame
  return { stream, first, abort }
}

async function nextFrame(pending: Promise<IteratorResult<MainTimelineFrame>>) {
  const frame = (await pending).value as MainTimelineFrame
  if (frame.kind !== "next") throw new Error("the frame is not a next frame")
  return frame
}

const replyLog = () => {
  const log = logBuilder()
  log.turnStart(1)
  log.user("u", [{ type: "text", text: "hi" }])
  log.assistant("r1", [{ type: "text", text: "hello" }])
  log.turnEnd(1)
  return log.log()
}

const kinds = (items: readonly MainTimelineItem[]) =>
  items.map((item) => (item.kind === "person" ? `person:${item.text}` : item.kind))

describe("the live Main timeline", () => {
  it("sends the pending messages of the inbox with the start frame", async () => {
    const log = logBuilder()
    log.turnStart(1)
    log.user("u1", [{ type: "text", text: "first" }])
    log.splice("next-step", 0, 0, [
      {
        id: "s1",
        role: "user",
        source: { kind: "user" },
        content: [{ type: "text", text: "wait" }],
      },
    ])
    const { view } = setup({ logs: new Map([["s", log.log()]]) })
    const { stream, first, abort } = await started(view)
    expect(first.pending).toEqual([
      {
        id: "s1",
        sessionId: "s",
        at: expect.any(Number),
        mode: "steer",
        author: { kind: "web" },
        text: "wait",
        images: [],
        files: [],
      },
    ])
    abort.abort()
    await stream.next()
  })

  it("reports a changed inbox and its emptied list without new items", async () => {
    const log = logBuilder()
    log.turnStart(1)
    log.user("u1", [{ type: "text", text: "first" }])
    const { view } = setup({ logs: new Map([["s", log.log()]]) })
    const { stream, first, abort } = await started(view)
    expect(first.pending).toEqual([])

    const queued = stream.next()
    view.sessionEvent(
      "s",
      log.splice("next-turn", 0, 0, [
        {
          id: "q1",
          role: "user",
          source: { kind: "user" },
          content: [{ type: "text", text: "later" }],
        },
      ]),
    )
    const frame = await nextFrame(queued)
    expect(frame).toMatchObject({
      kind: "next",
      items: [],
      updated: [],
      pending: [{ id: "q1", mode: "queue" }],
    })

    const read = stream.next()
    view.sessionEvent("s", log.user("q1", [{ type: "text", text: "later" }]))
    expect((await read).value).toMatchObject({
      kind: "next",
      items: [{ kind: "person", text: "later" }],
      pending: [],
    })
    abort.abort()
    await stream.next()
  })

  it("fills an approval from the ledger and sends it again when the ledger changes", async () => {
    const log = logBuilder()
    log.turnStart(1)
    log.user("u", [{ type: "text", text: "send it" }])
    log.result("c1", { meta: { actionId: "action-1" } })
    log.turnEnd(1)
    const { view, changeAction } = setup({
      logs: new Map([["s", log.log()]]),
      actions: [ACTION],
    })
    const { stream, first, abort } = await started(view)
    expect(first.items.at(-1)).toMatchObject({ kind: "approval", action: { id: "action-1" } })
    expect((first.items.at(-1) as { action: ConnectorActionView }).action.status).toEqual({
      state: "pending",
    })

    const next = stream.next()
    changeAction(APPROVED)
    const frame = await nextFrame(next)
    expect(frame).toMatchObject({
      kind: "next",
      items: [],
      updated: [{ kind: "approval", action: { id: "action-1", status: { state: "approved" } } }],
    })
    abort.abort()
    await stream.next()
  })

  it("keeps the last content it sent once the ledger forgets the action", async () => {
    const log = logBuilder()
    log.turnStart(1)
    log.user("u", [{ type: "text", text: "send it" }])
    log.result("c1", { meta: { actionId: "action-1" } })
    log.turnEnd(1)
    const { view, changeAction, forgetAction } = setup({
      logs: new Map([["s", log.log()]]),
      actions: [ACTION],
    })
    const { stream, first, abort } = await started(view)
    const next = stream.next()
    changeAction(APPROVED)
    expect((await next).value).toMatchObject({
      kind: "next",
      updated: [{ kind: "approval", action: { status: { state: "approved" } } }],
    })

    forgetAction("action-1")
    const later = stream.next()
    view.sessionEvent("s", log.user("u2", [{ type: "text", text: "again" }]))
    const frame = await nextFrame(later)
    expect(frame.updated).toEqual([])
    const approvals = (first.items as readonly MainTimelineItem[]).filter(
      (item) => item.kind === "approval",
    )
    expect(approvals).toHaveLength(1)
    abort.abort()
    await stream.next()
  })

  it("leaves an approval out when the ledger does not know its action", async () => {
    const log = logBuilder()
    log.turnStart(1)
    log.user("u", [{ type: "text", text: "send it" }])
    log.result("c1", { meta: { actionId: "action-1" } })
    log.turnEnd(1)
    const { view } = setup({ logs: new Map([["s", log.log()]]) })
    const { stream, first, abort } = await started(view)
    expect(kinds(first.items)).toEqual(["person:send it"])
    abort.abort()
    await stream.next()
  })

  it("adds the person who answered when the host records it", async () => {
    const log = logBuilder()
    log.turnStart(1)
    log.user("u", [{ type: "text", text: "plan it" }])
    log.call("c1", "ask_user_question", QUESTION_ARGS)
    log.result("c1", { content: ANSWER([{ id: "when", selected: ["Now"] }]) })
    log.turnEnd(1)
    const { view, recordAnswer } = setup({ logs: new Map([["s", log.log()]]) })
    const { stream, first, abort } = await started(view)
    const answer = first.items.find((item) => item.kind === "answer")
    expect(answer).toMatchObject({
      kind: "answer",
      outcome: { kind: "answered", answers: [{ id: "when", selected: ["Now"] }] },
    })
    expect((answer as { outcome: { author?: unknown } }).outcome.author).toBeUndefined()

    const next = stream.next()
    recordAnswer("s", "c1", { kind: "web" })
    const frame = await nextFrame(next)
    expect(frame).toMatchObject({
      kind: "next",
      items: [],
      updated: [{ kind: "answer", outcome: { author: { kind: "web" } } }],
    })
    abort.abort()
    await stream.next()
  })

  it("knows the person who answered before the answer is read", async () => {
    const log = logBuilder()
    log.turnStart(1)
    log.user("u", [{ type: "text", text: "plan it" }])
    log.call("c1", "ask_user_question", QUESTION_ARGS)
    log.result("c1", { content: ANSWER([{ id: "when", selected: ["Now"] }]) })
    log.turnEnd(1)
    const { view, recordAnswer } = setup({ logs: new Map([["s", log.log()]]) })
    recordAnswer("s", "c1", { kind: "channel", channel: "Discord" })
    const { stream, first, abort } = await started(view)
    expect(first.items.find((item) => item.kind === "answer")).toMatchObject({
      kind: "answer",
      outcome: { author: { kind: "channel", channel: "Discord" } },
    })
    abort.abort()
    await stream.next()
  })

  it("marks a reply with the channels it could not reach", async () => {
    const { view } = setup({
      logs: new Map([["s", replyLog()]]),
      undelivered: new Map([
        [key("bot", "r1"), [{ channel: "Discord", message: "Timed out", at: 100 }]],
      ]),
    })
    const { stream, first, abort } = await started(view)
    expect(first.items.find((item) => item.kind === "reply")).toMatchObject({
      kind: "reply",
      id: "r1",
      undelivered: [{ channel: "Discord", message: "Timed out", at: 100 }],
    })
    abort.abort()
    await stream.next()
  })

  it("sends a reply again when a channel could not take it", async () => {
    const { view, recordUndelivered } = setup({ logs: new Map([["s", replyLog()]]) })
    const { stream, first, abort } = await started(view)
    expect(first.items.find((item) => item.kind === "reply")).toMatchObject({ undelivered: [] })

    const next = stream.next()
    recordUndelivered("bot", "r1", [{ channel: "Discord", message: "Timed out", at: 100 }])
    const frame = await nextFrame(next)
    expect(frame).toMatchObject({
      kind: "next",
      items: [],
      updated: [
        { kind: "reply", id: "r1", undelivered: [{ channel: "Discord", message: "Timed out" }] },
      ],
    })
    abort.abort()
    await stream.next()
  })

  it("does not send a reply again when its records did not change", async () => {
    const log = logBuilder()
    log.turnStart(1)
    log.user("u", [{ type: "text", text: "hi" }])
    log.assistant("r1", [{ type: "text", text: "hello" }])
    log.turnEnd(1)
    const record = [{ channel: "Discord", message: "Timed out", at: 100 }]
    const { view, recordUndelivered } = setup({
      logs: new Map([["s", log.log()]]),
      undelivered: new Map([[key("bot", "r1"), record]]),
    })
    const { stream, abort } = await started(view)

    const next = stream.next()
    recordUndelivered("bot", "r1", [...record])
    view.sessionEvent("s", log.user("u2", [{ type: "text", text: "again" }]))
    const frame = await nextFrame(next)
    expect(frame).toMatchObject({ kind: "next", updated: [] })
    abort.abort()
    await stream.next()
  })

  it("reads the image of a pending message", async () => {
    const log = logBuilder()
    log.turnStart(1)
    log.user("u", [{ type: "text", text: "first" }])
    log.splice("next-turn", 0, 0, [
      {
        id: "q1",
        role: "user",
        source: { kind: "user" },
        content: [
          { type: "text", text: "look" },
          {
            type: "image",
            attachment: {
              attachmentId: "i1",
              mediaType: "image/png",
              bytes: 3,
              width: 1,
              height: 1,
            },
          },
        ],
      },
    ])
    const { view } = setup({ logs: new Map([["s", log.log()]]) })
    const { stream, abort } = await started(view)
    expect(await view.image("bot", "s", "i1", abort.signal)).toEqual({
      mediaType: "image/png",
      data: "AQID",
    })
    abort.abort()
    await stream.next()
  })

  it("sends only the items after the cursor when a stream continues", async () => {
    const log = logBuilder()
    log.turnStart(1)
    log.user("u1", [{ type: "text", text: "first" }])
    log.assistant("r1", [{ type: "text", text: "one" }])
    log.user("u2", [{ type: "text", text: "second" }])
    log.assistant("r2", [{ type: "text", text: "two" }])
    log.turnEnd(1)
    const { view } = setup({ logs: new Map([["s", log.log()]]) })
    const initial = await started(view)
    const cursorItem = initial.first.items[1] as MainTimelineItem
    initial.abort.abort()
    await initial.stream.next()

    const { stream, first, abort } = await continued(view, {
      sessionId: cursorItem.sessionId,
      seq: cursorItem.seq,
    })
    expect(first).toMatchObject({
      kind: "resume",
      mainSessionId: "s",
      items: [{ id: "u2" }, { id: "r2" }],
      updated: [],
      pending: [],
    })
    expect(first).not.toHaveProperty("earlier")
    abort.abort()
    await stream.next()
  })

  it("sends an approval and an undelivered reply again with the continuation", async () => {
    const log = logBuilder()
    log.turnStart(1)
    log.user("u", [{ type: "text", text: "send it" }])
    log.result("c1", { meta: { actionId: "action-1" } })
    log.assistant("r1", [{ type: "text", text: "done" }])
    log.turnEnd(1)
    const { view, changeAction, recordUndelivered } = setup({
      logs: new Map([["s", log.log()]]),
      actions: [ACTION],
    })
    const initial = await started(view)
    const cursorItem = initial.first.items.at(-1) as MainTimelineItem
    initial.abort.abort()
    await initial.stream.next()

    changeAction(APPROVED)
    recordUndelivered("bot", "r1", [{ channel: "Discord", message: "Timed out", at: 100 }])
    const { stream, first, abort } = await continued(view, {
      sessionId: cursorItem.sessionId,
      seq: cursorItem.seq,
    })
    expect(first).toMatchObject({
      kind: "resume",
      items: [],
      updated: [
        { kind: "approval", action: { id: "action-1", status: { state: "approved" } } },
        { kind: "reply", id: "r1", undelivered: [{ channel: "Discord" }] },
      ],
    })
    abort.abort()
    await stream.next()
  })

  it("starts from the latest items when the cursor is not in the bot's Mains", async () => {
    const { view } = setup({ logs: new Map([["s", replyLog()]]) })
    const { stream, first, abort } = await continued(view, { sessionId: "elsewhere", seq: 1 })
    expect(first.kind).toBe("start")
    abort.abort()
    await stream.next()
  })

  it("continues across a rotated Main", async () => {
    const old = logBuilder()
    old.turnStart(1)
    old.user("a", [{ type: "text", text: "old" }])
    old.assistant("b", [{ type: "text", text: "old reply" }])
    old.turnEnd(1)
    const current = logBuilder()
    current.turnStart(1)
    current.user("c", [{ type: "text", text: "new" }])
    current.assistant("d", [{ type: "text", text: "new reply" }])
    current.turnEnd(1)
    const { view } = setup({
      logs: new Map([
        ["old", old.log()],
        ["new", current.log()],
      ]),
      mains: [{ sessionId: "old", endedAt: 2000 }, { sessionId: "new" }],
    })
    const initial = await started(view)
    const cursorItem = initial.first.items[1] as MainTimelineItem
    initial.abort.abort()
    await initial.stream.next()

    const { stream, first, abort } = await continued(view, {
      sessionId: cursorItem.sessionId,
      seq: cursorItem.seq,
    })
    expect(first).toMatchObject({
      kind: "resume",
      mainSessionId: "new",
      items: [{ id: "c" }, { id: "d" }],
    })
    abort.abort()
    await stream.next()
  })
})
