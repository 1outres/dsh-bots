import { describe, expect, it } from "vitest"
import type { ManagedSessionRecord, RelayRecord } from "../src/host/managed/domain"
import { type ManagedEnding, sessionNotice } from "../src/host/managed/notice"
import { createManagedSessions } from "../src/host/managed/sessions"
import { createManagedStore } from "../src/host/managed/store"
import { createManagedTeller } from "../src/host/managed/teller"
import { createNoticeDelivery } from "../src/host/notices/delivery"
import type { NoticeRecord } from "../src/host/notices/domain"
import { createNoticeOutbox } from "../src/host/notices/outbox"
import type { BotManagedSession } from "../src/shared/managed-sessions"
import { manualClock, settle } from "./connectors-support"
import { memoryTable } from "./support/managed"
import { fakeNoticeAgent } from "./support/notices"
import { writeQueue } from "./support/storage"

const session = (sessionId: string, extra: Partial<BotManagedSession> = {}): BotManagedSession => ({
  botId: "a",
  sessionId,
  target: { kind: "bot" },
  answerer: "main",
  origin: "main",
  label: "Work",
  since: 1,
  ...extra,
})

const turnEnd = { kind: "turn", turn: { phase: "completed" } } as const

function outboxOver(notices: ReturnType<typeof memoryTable<NoticeRecord>>) {
  const clock = manualClock()
  let ids = 0
  const outbox = createNoticeOutbox({
    queue: writeQueue(),
    notices,
    shield: async (_botId, notice) => notice,
    newId: () => `n${++ids}`,
    now: clock.now,
  })
  return { outbox, clock }
}

describe("telling the Main about a managed session", () => {
  const setup = (
    shield: (
      botId: string,
      notice: { readonly text: string; readonly summary: string },
    ) => Promise<{ readonly text: string; readonly summary: string }> = async (_botId, notice) =>
      notice,
  ) => {
    const notices = memoryTable<NoticeRecord>()
    let ids = 0
    const outbox = createNoticeOutbox({
      queue: writeQueue(),
      notices,
      shield,
      newId: () => `n${++ids}`,
      now: () => 1,
    })
    const managed = new Map<string, BotManagedSession>([
      ["s1", session("s1")],
      ["s2", session("s2")],
    ])
    const teller = createManagedTeller({
      outbox,
      managed: (sessionId) => managed.get(sessionId),
    })
    return { notices, outbox, managed, teller }
  }

  it("tells a turn end as a notice about its session", async () => {
    const { outbox, teller } = setup()
    await teller.tell(session("s1"), turnEnd)
    expect(outbox.pending("a")).toMatchObject([
      {
        topic: "session",
        managedSession: "s1",
        text: '[session] "Work" (s1) — turn completed. Read it with session_read.',
      },
    ])
  })

  it("keeps the peer messages on a notice of a peer's turn", async () => {
    const { outbox, teller } = setup()
    await teller.tell(session("s1"), turnEnd, { peerMessages: ["p_1"] })
    expect(outbox.pending("a")).toMatchObject([
      { topic: "peer-session", managedSession: "s1", peerMessages: ["p_1"] },
    ])
  })

  it("stores nothing for a session the Main stopped managing while its notice was shielded", async () => {
    let unblock = () => {}
    const blocked = new Promise<void>((resolve) => {
      unblock = resolve
    })
    const { notices, outbox, managed, teller } = setup(async (_botId, notice) => {
      await blocked
      return notice
    })
    const gone = teller.tell(session("s1"), turnEnd)
    const kept = teller.tell(session("s2"), turnEnd)
    managed.delete("s1")
    unblock()
    await Promise.all([gone, kept])
    expect(outbox.pending("a").map((entry) => entry.managedSession)).toEqual(["s2"])
    expect(notices.map.size).toBe(1)
  })

  it("still tells the Main that it no longer manages a session", async () => {
    const { outbox, managed, teller } = setup()
    managed.delete("s1")
    await teller.tell(session("s1"), { kind: "released", by: "owner" })
    expect(outbox.pending("a")).toMatchObject([
      {
        topic: "session",
        managedSession: "s1",
        text: '[session] "Work" (s1) — your owner took this session back; you no longer manage it.',
      },
    ])
  })
})

describe("notices when the management of a session ends", () => {
  const setup = () => {
    const managedSessions = memoryTable<ManagedSessionRecord>()
    const relays = memoryTable<RelayRecord>()
    const notices = memoryTable<NoticeRecord>()
    const { outbox, clock } = outboxOver(notices)
    const main = fakeNoticeAgent()
    main.state.status = "running"
    const delivery = createNoticeDelivery({
      outbox,
      admit: (_botId, work) => work("m"),
      archived: () => false,
      ready: async () => {},
      resolve: async () => main.agent,
      hand: (work) => work(),
      later: clock.later,
      retry: { initialMs: 1_000, maxMs: 4_000 },
      warn: () => {},
    })
    const owners: Record<string, string> = { m: "a", s1: "a", s2: "a" }
    const members: Record<string, string> = { ws1: "w1" }
    const events: string[] = []
    const sessions = createManagedSessions({
      store: createManagedStore({ queue: writeQueue(), managedSessions, relays }),
      botOfSession: (sessionId) => owners[sessionId],
      workspaceOfSession: (sessionId) => members[sessionId],
      granted: (botId, workspaceId) => botId === "a" && workspaceId === "w1",
      mainOf: (botId) => (botId === "a" ? "m" : undefined),
      pastMain: () => false,
      isScheduleRun: () => false,
      archived: () => false,
      ended: async (ended, by) => {
        events.push(`ended ${ended.sessionId} ${by}`)
        await outbox.enqueue(
          ended.botId,
          "session",
          sessionNotice(ended, { kind: "released", by }),
          { managedSession: ended.sessionId },
        )
      },
      withdrawNotices: async (sessionId) => {
        events.push(`withdraw ${sessionId}`)
        await delivery.withdrawWhere((entry) => entry.managedSession === sessionId)
      },
      now: () => 10,
    })
    const tell = (sessionId: string, text: string) =>
      outbox.enqueue("a", "session", { text, summary: text }, { managedSession: sessionId })
    return { managedSessions, notices, outbox, main, delivery, events, sessions, tell }
  }

  interface Ending {
    readonly name: string
    readonly by: ManagedEnding
    readonly words: string
    run(h: ReturnType<typeof setup>): Promise<void>
  }

  const endings: Ending[] = [
    {
      name: "the owner takes the session back",
      by: "owner",
      words: "your owner took this session back; you no longer manage it.",
      run: (h) => h.sessions.release("a", "ws1", "owner"),
    },
    {
      name: "the owner archives the session",
      by: "archive",
      words: "archived by your owner; you no longer manage it.",
      run: (h) => h.sessions.archived("ws1"),
    },
    {
      name: "the owner withdraws the Workspace grant",
      by: "revoked",
      words: "your owner withdrew your access to its Workspace; you no longer manage it.",
      run: (h) => h.sessions.grantEnded("a", "w1", "revoked"),
    },
    {
      name: "the Workspace is removed",
      by: "workspace-removed",
      words: "its Workspace was removed from DSH; you no longer manage it.",
      run: (h) => h.sessions.grantEnded("a", "w1", "workspace-removed"),
    },
  ]

  it.each(endings)(
    "withdraws the waiting notices and tells the release when $name",
    async (ending) => {
      const h = setup()
      await h.sessions.entrust("a", "ws1")
      const old = await h.tell(
        "ws1",
        "[session] (ws1, Workspace w1) — turn completed. Read it with session_read.",
      )
      await settle()
      expect(h.main.state.inbox.map((message) => message.id)).toEqual([old.messageId])
      await ending.run(h)
      await settle()
      expect(h.events).toEqual(["withdraw ws1", `ended ws1 ${ending.by}`])
      const remaining = h.outbox.pending("a")
      expect(remaining.map((entry) => entry.text)).toEqual([
        `[session] (ws1, Workspace w1) — ${ending.words}`,
      ])
      expect(h.main.state.inbox.map((message) => message.id)).toEqual([remaining[0]?.messageId])
      expect(h.notices.map.has(old.id)).toBe(false)
      expect(h.sessions.get("ws1")).toBeUndefined()
    },
  )

  it("drops only the released session's waiting notices when the Main releases it", async () => {
    const h = setup()
    await h.sessions.entrust("a", "s1")
    await h.sessions.entrust("a", "s2")
    const dropped = await h.tell(
      "s1",
      "[session] (s1) — turn completed. Read it with session_read.",
    )
    const kept = await h.tell("s2", "[session] (s2) — turn completed. Read it with session_read.")
    const other = await h.outbox.enqueue("a", "connector", {
      text: "[BOT CONNECTOR NOTICE] done",
      summary: "done",
    })
    await settle()
    expect(h.main.state.inbox.map((message) => message.id)).toEqual([
      dropped.messageId,
      kept.messageId,
      other.messageId,
    ])
    await h.sessions.release("a", "s1", "main")
    await settle()
    expect(h.events).toEqual(["withdraw s1"])
    expect(h.outbox.pending("a").map((entry) => entry.id)).toEqual([kept.id, other.id])
    expect(h.main.state.inbox.map((message) => message.id)).toEqual([
      kept.messageId,
      other.messageId,
    ])
    expect(h.notices.map.has(dropped.id)).toBe(false)
  })

  it("keeps the waiting notices of a session the Main archives, because it still manages it", async () => {
    const h = setup()
    await h.sessions.entrust("a", "s1")
    const kept = await h.tell("s1", "[session] (s1) — turn completed. Read it with session_read.")
    await h.sessions.archiveByMain("a", "s1", async () => {})
    await settle()
    expect(h.events).toEqual([])
    expect(h.outbox.pending("a").map((entry) => entry.id)).toEqual([kept.id])
  })
})
