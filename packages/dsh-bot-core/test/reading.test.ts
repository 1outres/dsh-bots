import { describe, expect, it, vi } from "vitest"
import { messageHeader } from "../src/host/channels/header"
import type { LoggedEvent } from "../src/host/conversations/history"
import type { BotReadingRecord } from "../src/host/reading/domain"
import type { ConnectorActionView } from "../src/shared/approvals"
import type { BotReadingReady, BotReadingView } from "../src/shared/reading"
import { readingSetup } from "./reading-support"
import { ANSWER, logBuilder, message } from "./support/main-view"

const START: BotReadingRecord = {
  read: { kind: "start" },
  asOf: { kind: "start" },
  revision: 0,
  manual: false,
  updatedAt: 1,
}

const EXISTING = (at: number): BotReadingRecord => ({
  read: { kind: "time", at },
  asOf: { kind: "time", at },
  revision: 0,
  manual: false,
  updatedAt: at,
})

const ACTION: ConnectorActionView = {
  id: "a1",
  botId: "bot",
  connector: { id: "mail", name: "Mail" },
  tool: "send",
  toolName: "mail_send",
  args: {},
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

const ready = (view: BotReadingView | undefined): BotReadingReady => {
  if (view === undefined || view.state !== "ready") throw new Error("the reading is not ready")
  return view
}

const channelMessage = (id: string, text: string, owner: boolean) => {
  const header = messageHeader({
    channel: "Discord",
    place: { kind: "direct" },
    sender: { id: "1", displayName: "Alice", handle: "alice", bot: false },
    owner,
  })
  return {
    id,
    role: "user",
    content: [{ type: "text", text: `${header}\n${text}` }],
    source: { kind: "user" },
  }
}

describe("the reading of a bot's Main", () => {
  it("starts an existing bot with everything before the load read", async () => {
    const log = logBuilder()
    log.turnStart(1)
    log.user("u1", [{ type: "text", text: "hi" }])
    log.assistant("r1", [{ type: "text", text: "hello" }])
    log.turnEnd(1)
    const setup = readingSetup({
      logs: { s: log.log() },
      records: { bot: EXISTING(5000) },
    })
    await setup.ready()
    expect(setup.view("bot")).toMatchObject({
      state: "ready",
      unread: 0,
      manual: false,
      revision: 0,
      canMarkUnread: true,
    })
    expect(ready(setup.view("bot"))).not.toHaveProperty("first")
  })

  it("counts a new bot's greeting as unread", async () => {
    const log = logBuilder()
    log.turnStart(1)
    log.notice("greeting", "bot", "Bot: Main session started", "Hello")
    log.assistant("r1", [{ type: "text", text: "hello" }])
    log.turnEnd(1)
    const setup = readingSetup({
      logs: { s: log.log() },
      records: { bot: START },
    })
    await setup.ready()
    expect(setup.view("bot")).toMatchObject({
      state: "ready",
      unread: 1,
      canMarkUnread: false,
      first: { id: "r1", sessionId: "s" },
    })
  })

  it("keeps a reply written while the owner's message waited unread", async () => {
    const log = logBuilder()
    log.turnStart(1)
    log.splice("next-turn", 0, 0, [message("q1", "later")])
    log.assistant("r1", [{ type: "text", text: "reply" }])
    log.turnEnd(1)
    log.user("q1", [{ type: "text", text: "later" }])
    const setup = readingSetup({
      logs: { s: log.log() },
      records: { bot: START },
    })
    await setup.ready()
    expect(setup.view("bot")).toMatchObject({ state: "ready", unread: 1 })
    expect(ready(setup.view("bot")).first?.id).toBe("r1")
  })

  it("uses the first inbox splice of the owner's message", async () => {
    const log = logBuilder()
    log.turnStart(1)
    log.splice("next-turn", 0, 0, [message("q1", "later")])
    log.assistant("r1", [{ type: "text", text: "reply" }])
    log.splice("next-turn", 0, 1, [])
    log.splice("next-turn", 0, 0, [message("q1", "later")])
    log.turnEnd(1)
    log.user("q1", [{ type: "text", text: "later" }])
    const setup = readingSetup({
      logs: { s: log.log() },
      records: { bot: START },
    })
    await setup.ready()
    expect(setup.view("bot")).toMatchObject({ state: "ready", unread: 1 })
    expect(ready(setup.view("bot")).first?.id).toBe("r1")
  })

  it("moves read to a channel owner's message but not to another person's", async () => {
    const ownerLog = logBuilder()
    ownerLog.assistant("r1", [{ type: "text", text: "hello" }])
    ownerLog.user("u1", channelMessage("u1", "hi", true).content)
    const owner = readingSetup({
      logs: { s: ownerLog.log() },
      records: { bot: START },
    })
    await owner.ready()
    expect(owner.view("bot")).toMatchObject({ state: "ready", unread: 0 })

    const otherLog = logBuilder()
    otherLog.assistant("r1", [{ type: "text", text: "hello" }])
    otherLog.user("u1", channelMessage("u1", "hi", false).content)
    const other = readingSetup({
      logs: { s: otherLog.log() },
      records: { bot: START },
    })
    await other.ready()
    expect(other.view("bot")).toMatchObject({ state: "ready", unread: 1 })
  })

  it("stays unread after the owner's earlier message until a later message comes", async () => {
    const log = logBuilder()
    log.turnStart(1)
    log.splice("next-turn", 0, 0, [message("q1", "later")])
    log.assistant("r1", [{ type: "text", text: "reply" }])
    log.turnEnd(1)
    const setup = readingSetup({
      logs: { s: log.log() },
      records: { bot: START },
    })
    await setup.ready()
    await setup.tracker.markRead("bot")
    await setup.tracker.markUnread("bot")
    expect(setup.view("bot")).toMatchObject({
      state: "ready",
      unread: 1,
      manual: true,
      revision: 1,
    })

    log.user("q1", [{ type: "text", text: "later" }])
    setup.emit("s", log.events.at(-1) as LoggedEvent)
    expect(setup.view("bot")).toMatchObject({ state: "ready", unread: 1, manual: true })

    log.user("u2", [{ type: "text", text: "later" }])
    setup.emit("s", log.events.at(-1) as LoggedEvent)
    expect(setup.view("bot")).toMatchObject({ state: "ready", unread: 0, manual: false })
  })

  it("ignores a stale acknowledgement and never moves the read position back", async () => {
    const log = logBuilder()
    log.assistant("r1", [{ type: "text", text: "one" }])
    log.assistant("r2", [{ type: "text", text: "two" }])
    const setup = readingSetup({
      logs: { s: log.log() },
      records: { bot: START },
    })
    await setup.ready()
    await setup.tracker.markRead("bot")
    await setup.tracker.markUnread("bot")
    const first = ready(setup.view("bot")).first
    if (first === undefined) throw new Error("the bot has no unread item")
    const through = { sessionId: first.sessionId, seq: first.seq }

    await setup.tracker.acknowledge("bot", through, 0)
    expect(setup.view("bot")).toMatchObject({ state: "ready", unread: 1, revision: 1 })

    await setup.tracker.acknowledge("bot", through, 1)
    expect(setup.view("bot")).toMatchObject({ state: "ready", unread: 0, manual: false })

    const later = { sessionId: first.sessionId, seq: first.seq + 1 }
    await setup.tracker.acknowledge("bot", later, 1)
    await setup.tracker.acknowledge("bot", through, 1)
    expect(setup.view("bot")).toMatchObject({ state: "ready", unread: 0 })
  })

  it("keeps the former Main's unread items when the Main rotates", async () => {
    const firstLog = logBuilder()
    firstLog.assistant("r1", [{ type: "text", text: "one" }])
    const secondLog = logBuilder()
    secondLog.assistant("r2", [{ type: "text", text: "two" }])
    const setup = readingSetup({
      logs: { m1: firstLog.log(), m2: secondLog.log() },
      mains: { bot: [{ sessionId: "m1" }] },
      records: { bot: START },
    })
    await setup.ready()
    expect(setup.view("bot")).toMatchObject({ state: "ready", unread: 1 })
    setup.rotate("bot", { sessionId: "m2" })
    await setup.waitFor(
      (snapshot) => snapshot.bots.bot?.state === "ready" && snapshot.bots.bot.unread === 2,
    )
    expect(ready(setup.view("bot")).first?.id).toBe("r1")
  })

  it("stops counting a question when it is answered", async () => {
    const log = logBuilder()
    log.call("c1", "ask_user_question", { questions: [{ id: "q", question: "When?" }] })
    const setup = readingSetup({
      logs: { s: log.log() },
      records: { bot: START },
    })
    await setup.ready()
    expect(setup.view("bot")).toMatchObject({ state: "ready", unread: 1 })
    log.result("c1", { content: ANSWER([{ id: "q", selected: ["now"] }]) })
    setup.emit("s", log.events.at(-1) as LoggedEvent)
    expect(setup.view("bot")).toMatchObject({ state: "ready", unread: 0 })
  })

  it("stops counting an approval when it is decided", async () => {
    const log = logBuilder()
    log.call("c1", "mail_send", {})
    log.result("c1", { meta: { actionId: "a1" } })
    const setup = readingSetup({
      logs: { s: log.log() },
      records: { bot: START },
      actions: [ACTION],
    })
    await setup.ready()
    expect(setup.view("bot")).toMatchObject({ state: "ready", unread: 1 })
    setup.changeAction(APPROVED)
    expect(setup.view("bot")).toMatchObject({ state: "ready", unread: 0 })
  })

  it("adds an event that arrives during the first read once", async () => {
    const log = logBuilder()
    log.assistant("r1", [{ type: "text", text: "one" }])
    log.assistant("r2", [{ type: "text", text: "two" }])
    const setup = readingSetup({
      logs: { s: log.log() },
      records: { bot: START },
      available: false,
    })
    let startRead: () => void = () => {}
    let release: () => void = () => {}
    const readStarted = new Promise<void>((resolve) => {
      startRead = resolve
    })
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    setup.setHook(async () => {
      startRead()
      await gate
    })
    setup.setAvailable(true)
    await readStarted
    setup.emit("s", log.events[1] as LoggedEvent)
    log.assistant("r3", [{ type: "text", text: "three" }])
    setup.emit("s", log.events.at(-1) as LoggedEvent)
    release()
    await setup.waitFor(
      (snapshot) => snapshot.bots.bot?.state === "ready" && snapshot.bots.bot.unread === 3,
    )
    expect(setup.view("bot")).toMatchObject({ state: "ready", unread: 3 })
  })

  it("reports a failed read and retries on the next event", async () => {
    const log = logBuilder()
    log.assistant("r1", [{ type: "text", text: "one" }])
    const setup = readingSetup({
      logs: { s: log.log() },
      records: { bot: START },
      available: false,
    })
    setup.setFailure("boom")
    setup.setAvailable(true)
    await setup.failed()
    const readsAfterFailure = setup.reads.length
    setup.setFailure(undefined)
    log.assistant("r2", [{ type: "text", text: "two" }])
    setup.logs.set("s", log.log())
    setup.emit("s", log.events.at(-1) as LoggedEvent)
    await setup.waitFor(
      (snapshot) => snapshot.bots.bot?.state === "ready" && snapshot.bots.bot.unread === 2,
    )
    expect(setup.reads.length).toBeGreaterThan(readsAfterFailure)
    expect(setup.view("bot")).toMatchObject({ state: "ready", unread: 2 })
  })

  it("refuses to acknowledge a session that is not one of the bot's Mains", async () => {
    const log = logBuilder()
    log.assistant("r1", [{ type: "text", text: "one" }])
    const setup = readingSetup({
      logs: { s: log.log() },
      records: { bot: START },
    })
    await setup.ready()
    await expect(
      setup.tracker.acknowledge("bot", { sessionId: "other", seq: 1 }, 0),
    ).rejects.toThrow(/not one of the bot's Mains/)
  })

  it("drops a removed bot from the snapshot and deletes its record", async () => {
    const log = logBuilder()
    log.assistant("r1", [{ type: "text", text: "one" }])
    const setup = readingSetup({
      logs: { s: log.log() },
      records: { bot: START },
    })
    await setup.ready()
    await setup.removeBot("bot")
    await setup.waitFor((snapshot) => snapshot.bots.bot === undefined)
    expect(setup.positions.get("bot")).toBeUndefined()
  })

  it("marks the item before the target unread so a new tracker still counts one", async () => {
    const oldLog = logBuilder()
    for (let index = 0; index < 5; index += 1) {
      oldLog.assistant(`o${index}`, [{ type: "text", text: "old" }])
    }
    const newLog = logBuilder()
    newLog.assistant("n1", [{ type: "text", text: "new" }])
    const logs = { old: oldLog.log(), new: newLog.log() }
    const mains = { bot: [{ sessionId: "old", endedAt: 5000 }, { sessionId: "new" }] }
    const first = readingSetup({ logs, mains, records: { bot: EXISTING(5000) } })
    await first.ready()
    expect(first.view("bot")).toMatchObject({ state: "ready", unread: 0 })
    await first.tracker.markUnread("bot")
    expect(first.view("bot")).toMatchObject({ state: "ready", unread: 1 })
    await first.flush()
    expect(first.positions.get("bot")?.read).toEqual({
      kind: "position",
      sessionId: "new",
      seq: 0,
    })
    const second = readingSetup({ logs, mains, positions: first.positions })
    await second.ready()
    expect(second.view("bot")).toMatchObject({ state: "ready", unread: 1 })
  })

  it("resolves a time mark in the current Main and reads only that Main again", async () => {
    const oldLog = logBuilder()
    oldLog.assistant("o1", [{ type: "text", text: "old" }])
    const newLog = logBuilder()
    newLog.assistant("n1", [{ type: "text", text: "new" }])
    const logs = { old: oldLog.log(), new: newLog.log() }
    const mains = { bot: [{ sessionId: "old", endedAt: 2000 }, { sessionId: "new" }] }
    const first = readingSetup({ logs, mains, records: { bot: EXISTING(5000) } })
    await first.ready()
    expect(first.reads).toEqual(["new"])
    await first.flush()
    expect(first.positions.get("bot")?.read).toEqual({
      kind: "position",
      sessionId: "new",
      seq: 1,
    })
    const second = readingSetup({ logs, mains, positions: first.positions })
    await second.ready()
    expect(second.reads).toEqual(["new"])
  })

  it("resolves a time mark before the current Main's items to seq 0", async () => {
    const oldLog = logBuilder()
    oldLog.assistant("o1", [{ type: "text", text: "old" }])
    const newLog = logBuilder()
    newLog.assistant("n1", [{ type: "text", text: "new" }])
    const logs = { old: oldLog.log(), new: newLog.log() }
    const mains = { bot: [{ sessionId: "old", endedAt: 100 }, { sessionId: "new" }] }
    const first = readingSetup({ logs, mains, records: { bot: EXISTING(200) } })
    await first.ready()
    expect(first.reads).toEqual(["new"])
    await first.flush()
    expect(first.positions.get("bot")?.read).toEqual({
      kind: "position",
      sessionId: "new",
      seq: 0,
    })
    expect(first.view("bot")).toMatchObject({ state: "ready", unread: 1 })
    const second = readingSetup({ logs, mains, positions: first.positions })
    await second.ready()
    expect(second.reads).toEqual(["new"])
    expect(second.view("bot")).toMatchObject({ state: "ready", unread: 1 })
  })

  it("shows a listed bot without a record as failed", async () => {
    const log = logBuilder()
    log.assistant("r1", [{ type: "text", text: "one" }])
    const setup = readingSetup({ logs: { s: log.log() }, records: {} })
    await setup.failed()
    expect(setup.view("bot")).toEqual({ state: "failed" })
  })

  it("recomputes only the bot whose view changed", async () => {
    const aLog = logBuilder()
    aLog.call("c1", "mail_send", {})
    aLog.result("c1", { meta: { actionId: "a1" } })
    const bLog = logBuilder()
    bLog.assistant("r1", [{ type: "text", text: "one" }])
    const setup = readingSetup({
      logs: { sa: aLog.log(), sb: bLog.log() },
      mains: { a: [{ sessionId: "sa" }], b: [{ sessionId: "sb" }] },
      records: { a: START, b: START },
      actions: [{ ...ACTION, botId: "a" }],
    })
    await setup.ready("a")
    await setup.ready("b")
    setup.resetActionViewCalls()

    bLog.assistant("r2", [{ type: "text", text: "two" }])
    setup.emit("sb", bLog.events.at(-1) as LoggedEvent)
    expect(setup.actionViewCalls()).toBe(0)

    aLog.notice("n1", "bot-schedule", "summary", "text")
    setup.emit("sa", aLog.events.at(-1) as LoggedEvent)
    expect(setup.actionViewCalls()).toBe(0)

    aLog.assistant("r2", [{ type: "text", text: "two" }])
    setup.emit("sa", aLog.events.at(-1) as LoggedEvent)
    expect(setup.actionViewCalls()).toBeGreaterThan(0)
  })

  it("warns with the reason of a failed read once", async () => {
    const log = logBuilder()
    log.assistant("r1", [{ type: "text", text: "one" }])
    const setup = readingSetup({
      logs: { s: log.log() },
      records: { bot: START },
      available: false,
    })
    setup.setFailure("boom")
    setup.setAvailable(true)
    await setup.failed()
    expect(setup.warnings).toHaveLength(1)
    expect(setup.warnings[0]).toContain("boom")
    const reads = setup.reads.length
    setup.emit("s", log.events[0] as LoggedEvent)
    await vi.waitFor(() => {
      expect(setup.reads.length).toBeGreaterThan(reads)
    })
    expect(setup.warnings).toHaveLength(1)
  })
})
