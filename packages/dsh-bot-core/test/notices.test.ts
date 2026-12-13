import { describe, expect, it } from "vitest"
import { createNoticeDelivery, handOffOf, type NoticeMessage } from "../src/host/notices/delivery"
import { NOTICES_DOMAIN, type NoticeRecord, noticeRecordSchema } from "../src/host/notices/domain"
import { createNoticeOutbox } from "../src/host/notices/outbox"
import { memoryTable } from "./channels-support"
import { manualClock, settle } from "./connectors-support"
import { fakeNoticeAgent } from "./support/notices"
import { writeQueue } from "./support/storage"

function setup(stored: [string, NoticeRecord][] = []) {
  const clock = manualClock()
  const notices = memoryTable<NoticeRecord>()
  for (const [id, record] of stored) notices.rows.set(id, record)
  let ids = 0
  const outbox = createNoticeOutbox({
    queue: writeQueue(),
    notices,
    shield: async (_botId, notice) => notice,
    newId: () => `id-${++ids}`,
    now: clock.now,
  })
  const main = fakeNoticeAgent()
  const next = fakeNoticeAgent()
  const flags = { archived: false, failResolve: false, main: "main-1" }
  const resolved: string[] = []
  const delivery = createNoticeDelivery({
    outbox,
    admit: (botId, work) => work(botId === "b1" ? flags.main : undefined),
    archived: () => flags.archived,
    ready: async () => {},
    async resolve(sessionId) {
      resolved.push(sessionId)
      if (flags.failResolve) throw new Error("cannot resume")
      return sessionId === "main-1" ? main.agent : next.agent
    },
    hand: (work) => work(),
    later: clock.later,
    retry: { initialMs: 1_000, maxMs: 4_000 },
    warn: () => {},
  })
  return { clock, notices, outbox, main, next, flags, delivery, resolved }
}

const text = { text: "[BOT CONNECTOR NOTICE] done", summary: "mail_send approved and ran" }

describe("notice outbox and delivery", () => {
  it("stores a notice first, wakes an idle Main with it, and drops it once recorded", async () => {
    const { outbox, main, delivery, notices } = setup()
    const entry = await outbox.enqueue("b1", "connector", text)
    expect(notices.rows.get(entry.id)).toMatchObject({ botId: "b1", messageId: entry.messageId })
    await settle()
    expect(main.state.handed).toEqual([`followup ${entry.messageId}`])
    expect(main.state.inbox[0]).toEqual({
      id: entry.messageId,
      role: "user",
      content: [{ type: "text", text: text.text }],
      source: { kind: "bot-connector", form: "notice", summary: text.summary },
    })
    for (const id of main.record()) delivery.recorded(id)
    await settle()
    expect(notices.rows.size).toBe(0)
  })

  it("sends a notice the former Main never recorded to the new Main", async () => {
    const { outbox, main, next, flags, delivery, notices } = setup()
    const entry = await outbox.enqueue("b1", "connector", text)
    await settle()
    expect(main.state.handed).toEqual([`followup ${entry.messageId}`])
    main.state.inbox = []
    main.state.status = "idle"
    flags.main = "main-2"
    delivery.mainChanged("b1")
    await settle()
    expect(next.state.handed).toEqual([`followup ${entry.messageId}`])
    for (const id of next.record()) delivery.recorded(id)
    await settle()
    expect(notices.rows.size).toBe(0)
  })

  it("injects into a running Main without waking it", async () => {
    const { outbox, main } = setup()
    main.state.status = "running"
    const entry = await outbox.enqueue("b1", "connector", text)
    await settle()
    expect(main.state.handed).toEqual([`inject ${entry.messageId}`])
  })

  it("queues a schedule notice for its own turn after the running one, never into it", async () => {
    const { outbox, main } = setup()
    main.state.status = "running"
    const entry = await outbox.enqueue("b1", "schedule", {
      text: '[schedule] "Digest" (job-1)',
      summary: 'Schedule "Digest": run',
    })
    await settle()
    expect(main.state.handed).toEqual([`followup ${entry.messageId}`])
    expect(main.state.inbox[0]?.source.kind).toBe("bot-schedule")
  })

  it("queues a file notice for its own turn, from its own source", async () => {
    const { outbox, main } = setup()
    main.state.status = "running"
    const entry = await outbox.enqueue("b1", "file", {
      text: "1 file you presented did not reach every chat channel connected to you:",
      summary: "1 file you presented did not reach every chat channel",
    })
    await settle()
    expect(main.state.handed).toEqual([`followup ${entry.messageId}`])
    expect(main.state.inbox[0]?.source.kind).toBe("bot-file")
  })

  it("leaves a schedule notice waiting while the turn runs, and re-sends it once dropped", async () => {
    const { outbox, main, delivery, clock } = setup()
    main.state.status = "running"
    const waiting = await outbox.enqueue("b1", "schedule", { text: "s", summary: "s" })
    await settle()
    const connector = await outbox.enqueue("b1", "connector", text)
    await settle()
    expect(main.state.handed).toEqual([
      `followup ${waiting.messageId}`,
      `inject ${connector.messageId}`,
    ])
    main.state.inbox = []
    await outbox.enqueue("b1", "connector", text)
    await settle()
    expect(main.state.handed.filter((line) => line.endsWith(waiting.messageId))).toHaveLength(1)
    main.state.status = "idle"
    delivery.idle("main-1")
    await clock.advance(1_000)
    expect(main.state.handed.filter((line) => line.endsWith(waiting.messageId))).toEqual([
      `followup ${waiting.messageId}`,
      `followup ${waiting.messageId}`,
    ])
  })

  it("hands a notice by its topic's timing", () => {
    expect(handOffOf("next-step", "running")).toBe("inject")
    expect(handOffOf("next-turn", "running")).toBe("followup")
    expect(handOffOf("next-step", "idle")).toBe("followup")
    expect(handOffOf("next-turn", "idle")).toBe("followup")
  })

  it("sends a notice the turn dropped again with the same message id, after a backoff", async () => {
    const { outbox, main, delivery, clock } = setup()
    const entry = await outbox.enqueue("b1", "connector", text)
    await settle()
    main.state.inbox = []
    main.state.status = "idle"
    delivery.idle("main-1")
    await settle()
    expect(main.state.handed).toHaveLength(1)
    await clock.advance(1_000)
    expect(main.state.handed).toEqual([
      `followup ${entry.messageId}`,
      `followup ${entry.messageId}`,
    ])
  })

  it("waits a backoff before waking the Main again when its turn failed and gave the notice back", async () => {
    const { outbox, main, delivery, clock } = setup()
    const entry = await outbox.enqueue("b1", "schedule", { text: "s", summary: "s" })
    await settle()
    main.state.status = "idle"
    delivery.idle("main-1")
    await settle()
    expect(main.state.handed).toEqual([`followup ${entry.messageId}`])
    await clock.advance(1_000)
    expect(main.state.handed).toEqual([
      `followup ${entry.messageId}`,
      `followup ${entry.messageId}`,
    ])
    expect(main.state.inbox.map((message) => message.id)).toEqual([entry.messageId])
  })

  it("doubles the backoff while the turns keep failing, and starts over once a notice is recorded", async () => {
    const { outbox, main, delivery, clock } = setup()
    const fail = () => {
      main.state.status = "idle"
      delivery.idle("main-1")
    }
    const first = await outbox.enqueue("b1", "schedule", { text: "s", summary: "s" })
    await settle()
    fail()
    await clock.advance(1_000)
    expect(main.state.handed).toHaveLength(2)
    fail()
    await clock.advance(1_000)
    expect(main.state.handed).toHaveLength(2)
    await clock.advance(1_000)
    expect(main.state.handed).toHaveLength(3)
    for (const id of main.record()) delivery.recorded(id)
    main.state.status = "idle"
    await settle()
    const second = await outbox.enqueue("b1", "schedule", { text: "t", summary: "t" })
    await settle()
    fail()
    await clock.advance(1_000)
    expect(main.state.handed.filter((line) => line.endsWith(second.messageId))).toHaveLength(2)
    expect(main.state.handed.filter((line) => line.endsWith(first.messageId))).toHaveLength(3)
  })

  it("re-sends undelivered notices after a restart, never twice", async () => {
    const stored: [string, NoticeRecord][] = [
      [
        "n1",
        { botId: "b1", topic: "connector", messageId: "m1", text: "a", summary: "a", createdAt: 1 },
      ],
      [
        "n2",
        { botId: "b1", topic: "connector", messageId: "m2", text: "b", summary: "b", createdAt: 2 },
      ],
      [
        "n3",
        { botId: "b1", topic: "connector", messageId: "m3", text: "c", summary: "c", createdAt: 3 },
      ],
    ]
    const { main, delivery, notices } = setup(stored)
    main.state.history.push("m1")
    main.state.inbox.push({ id: "m2" } as NoticeMessage)
    delivery.start()
    await settle()
    expect(notices.rows.has("n1")).toBe(false)
    expect(main.state.handed).toEqual(["followup m2", "inject m3"])
    expect(main.state.inbox.map((message) => message.id)).toEqual(["m2", "m3"])
  })

  it("waits while the Main is archived or cannot be resumed, then delivers", async () => {
    const { outbox, main, flags, clock, resolved } = setup()
    flags.archived = true
    await outbox.enqueue("b1", "connector", text)
    await settle()
    expect(resolved).toEqual([])
    flags.archived = false
    flags.failResolve = true
    await clock.advance(1_000)
    expect(resolved).toEqual(["main-1"])
    flags.failResolve = false
    await clock.advance(2_000)
    expect(main.state.handed).toHaveLength(1)
  })

  it("keeps a notice of a bot without a Main, and forgets deleted bots' notices", async () => {
    const { outbox, notices } = setup()
    await outbox.enqueue("b2", "connector", text)
    await settle()
    expect(notices.rows.size).toBe(1)
    await outbox.purge((botId) => botId !== "b2")
    expect(notices.rows.size).toBe(0)
  })
})

describe("withdrawing a notice and telling who got one", () => {
  it("withdraws a waiting notice, unqueues a handed one and keeps a recorded one", async () => {
    const { outbox, main, delivery } = setup()
    const delivered: string[] = []
    outbox.onDelivered((entry) => delivered.push(`${entry.topic} ${entry.peerMessages?.join(",")}`))
    const first = await outbox.enqueue(
      "b9",
      "peer",
      { text: "[peer] a", summary: "A" },
      {
        origin: { peerMessages: ["p_1"] },
      },
    )
    expect(await delivery.withdraw(first.id)).toBe("withdrawn")
    expect(outbox.entry(first.id)).toBeUndefined()
    expect(await delivery.withdraw(first.id)).toBe("gone")
    delivery.start()
    const handed = await outbox.enqueue(
      "b1",
      "peer",
      { text: "[peer] b", summary: "B" },
      {
        origin: { peerMessages: ["p_2"] },
      },
    )
    await settle()
    expect(main.state.inbox.map((message) => message.id)).toEqual([handed.messageId])
    expect(main.state.inbox[0]?.source).toMatchObject({ kind: "bot-peer", peerMessages: ["p_2"] })
    expect(await delivery.withdraw(handed.id)).toBe("withdrawn")
    expect(main.state.inbox).toEqual([])
    const read = await outbox.enqueue(
      "b1",
      "peer",
      { text: "[peer] c", summary: "C" },
      {
        origin: { peerMessages: ["p_3"] },
      },
    )
    await settle()
    main.record()
    expect(await delivery.withdraw(read.id)).toBe("recorded")
    expect(delivered).toEqual(["peer p_3"])
  })

  it("refuses peer messages on other topics and a peer notice without its message", async () => {
    const { outbox } = setup()
    await expect(
      outbox.enqueue(
        "b1",
        "session",
        { text: "x", summary: "x" },
        {
          origin: { peerMessages: ["p_1"] },
        },
      ),
    ).rejects.toThrow("carries no peer messages")
    await expect(outbox.enqueue("b1", "peer", { text: "x", summary: "x" })).rejects.toThrow(
      "exactly the peer message",
    )
  })
})

describe("the notice of a managed session", () => {
  it("stores the session a session notice is about, and refuses the field on another topic", async () => {
    const { outbox, notices } = setup()
    const entry = await outbox.enqueue("b1", "session", text, { managedSession: "s1" })
    expect(notices.rows.get(entry.id)).toMatchObject({ topic: "session", managedSession: "s1" })
    await expect(outbox.enqueue("b1", "connector", text, { managedSession: "s1" })).rejects.toThrow(
      'a "connector" notice is about no managed session',
    )
    await expect(outbox.enqueue("b1", "session", text)).rejects.toThrow(
      'a "session" notice carries the session it is about',
    )
    await expect(outbox.enqueue("b1", "peer-session", text)).rejects.toThrow(
      'a "peer-session" notice carries the session it is about',
    )
  })

  it("withdraws only the waiting notices of the session whose management ended", async () => {
    const { outbox, main, delivery } = setup()
    main.state.status = "running"
    const gone = await outbox.enqueue("b1", "session", text, { managedSession: "s1" })
    const kept = await outbox.enqueue("b1", "session", text, { managedSession: "s2" })
    const other = await outbox.enqueue("b1", "connector", text)
    await settle()
    expect(main.state.inbox.map((message) => message.id)).toEqual([
      gone.messageId,
      kept.messageId,
      other.messageId,
    ])
    expect(await delivery.withdrawWhere((entry) => entry.managedSession === "s1")).toEqual([gone])
    expect(outbox.pending("b1").map((entry) => entry.id)).toEqual([kept.id, other.id])
    expect(main.state.inbox.map((message) => message.id)).toEqual([kept.messageId, other.messageId])
  })

  it("stores nothing when the session stops being managed while its notice is shielded", async () => {
    const notices = memoryTable<NoticeRecord>()
    let unblock = () => {}
    const blocked = new Promise<void>((resolve) => {
      unblock = resolve
    })
    let ids = 0
    const outbox = createNoticeOutbox({
      queue: writeQueue(),
      notices,
      shield: async (_botId, notice) => {
        await blocked
        return notice
      },
      newId: () => `id-${++ids}`,
      now: () => 1,
    })
    let managed = true
    const storing = outbox.enqueueIf(() => managed, "b1", "session", text, {
      managedSession: "s1",
    })
    managed = false
    unblock()
    expect(await storing).toBeUndefined()
    expect(notices.rows.size).toBe(0)
    expect(outbox.pending("b1")).toEqual([])
  })

  it("removes what it stored when the session stops being managed during the write", async () => {
    const notices = memoryTable<NoticeRecord>()
    let unblock = () => {}
    const written = new Promise<void>((resolve) => {
      unblock = resolve
    })
    const put = notices.put
    notices.put = async (id, record) => {
      await written
      await put(id, record)
    }
    let ids = 0
    const outbox = createNoticeOutbox({
      queue: writeQueue(),
      notices,
      shield: async (_botId, notice) => notice,
      newId: () => `id-${++ids}`,
      now: () => 1,
    })
    let managed = true
    const storing = outbox.enqueueIf(() => managed, "b1", "session", text, {
      managedSession: "s1",
    })
    await settle()
    managed = false
    unblock()
    expect(await storing).toBeUndefined()
    expect(notices.rows.size).toBe(0)
    expect(outbox.pending("b1")).toEqual([])
  })

  it("stores the notice while its session is managed", async () => {
    const { outbox } = setup()
    const managed = true
    const entry = await outbox.enqueueIf(() => managed, "b1", "session", text, {
      managedSession: "s1",
    })
    expect(entry).toMatchObject({ topic: "session", managedSession: "s1" })
    expect(outbox.pending("b1")).toEqual([entry])
  })

  it("reads a notice saved before version 9, when notices did not name their session", async () => {
    const old: NoticeRecord = {
      botId: "b1",
      topic: "session",
      messageId: "m1",
      text: "[session] (s1) — turn completed. Read it with session_read.",
      summary: "turn completed",
      createdAt: 1,
    }
    expect(NOTICES_DOMAIN.version).toBe(10)
    expect(NOTICES_DOMAIN.compatibleVersions).toContain(8)
    expect(noticeRecordSchema.parse(old)).toEqual(old)
    const { outbox, main, delivery } = setup([["n1", old]])
    expect(outbox.pending("b1").map((entry) => entry.messageId)).toEqual(["m1"])
    delivery.start()
    await settle()
    expect(main.state.handed).toEqual(["followup m1"])
  })
})
