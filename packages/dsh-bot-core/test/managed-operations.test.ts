import { describe, expect, it } from "vitest"
import type { LoggedEvent } from "../src/host/conversations/history"
import { createManagedFollow } from "../src/host/managed/follow"
import { createMainForks } from "../src/host/managed/forks"
import { type SessionNoticeEvent, sessionNotice } from "../src/host/managed/notice"
import { createManagedTools } from "../src/host/managed/tools"
import { renderTranscript, SESSION_VOICES, transcriptOf } from "../src/host/managed/transcript"
import type { OperatorRoute } from "../src/host/operator/contract"
import type { TranscriptMessage } from "../src/host/spoken-messages"
import type { BotManagedSession } from "../src/shared/managed-sessions"
import { expectLosslessJson } from "./support/lossless"
import type { FakeOperatorOptions } from "./support/managed"
import { fakeFastMode, fakeOperator, fakeSources, workspaceGate, world } from "./support/managed"

const message = (
  id: string,
  role: string,
  content: TranscriptMessage["content"],
  extra: Partial<TranscriptMessage> = {},
): TranscriptMessage => ({
  id,
  role,
  source: { kind: role === "user" ? "user" : role === "tool" ? "tool" : "model" },
  content,
  ...extra,
})

const text = (value: string) => [{ type: "text", text: value }]

const call = (id: string, name: string) => ({ type: "tool-call", id, name, arguments: "{}" })

const result = (id: string, callId: string) =>
  message(id, "tool", text(`out ${id}`), { toolCallId: callId })

describe("the window session_read shows", () => {
  const messages: TranscriptMessage[] = [
    message("u1", "user", text("Fix it.")),
    message("a1", "assistant", [
      ...text("Looking."),
      call("c1", "bash"),
      call("c2", "bash"),
      call("c3", "read"),
      call("c4", "bash"),
    ]),
    result("t1", "c1"),
    result("t2", "c2"),
    result("t3", "c3"),
    message("a2", "assistant", text("Half done.")),
    result("t4", "c4"),
    message("a3", "assistant", text("Done.")),
  ]
  const ids = (options: Parameters<typeof transcriptOf>[1]) =>
    transcriptOf(messages, options, SESSION_VOICES).entries.map((entry) => entry.id)

  it("counts only what people and the model wrote against limit", () => {
    expect(ids({ limit: 2, tools: 10 })).toEqual(["t1", "t2", "t3", "a2", "t4", "a3"])
    expect(transcriptOf(messages, { limit: 2, tools: 10 }, SESSION_VOICES).omitted).toBe(2)
    expect(ids({ limit: 1, tools: 10 })).toEqual(["t4", "a3"])
    expect(ids({ limit: 10, tools: 10 })).toEqual(["u1", "a1", "t1", "t2", "t3", "a2", "t4", "a3"])
  })

  it("shows the newest tool results up to tools and counts the others where they were", () => {
    const transcript = transcriptOf(messages, { limit: 10, tools: 1 }, SESSION_VOICES)
    expect(transcript.entries.map((entry) => entry.id)).toEqual(["u1", "a1", "a2", "t4", "a3"])
    expect(transcript.toolsLeftOut).toEqual([
      {
        before: "a2",
        count: 3,
        tools: [
          { name: "bash", count: 2 },
          { name: "read", count: 1 },
        ],
      },
    ])
    expect(renderTranscript({ sessionId: "s2" }, transcript)).toContain(
      "--- session [a1]\nLooking.\n(3 tool results left out: bash ×2, read; ask for more with tools)\n--- session [a2]",
    )
    const none = transcriptOf(messages, { limit: 1, tools: 0 }, SESSION_VOICES)
    expect(none.entries.map((entry) => entry.id)).toEqual(["a3"])
    expect(renderTranscript({ sessionId: "s2" }, none)).toBe(
      "(3 earlier messages left out)\n(1 tool result left out: bash; ask for more with tools)\n--- session [a3]\nDone.",
    )
    const trailing = transcriptOf(
      messages.slice(0, 7),
      { after: "a2", limit: 5, tools: 0 },
      SESSION_VOICES,
    )
    expect(trailing.toolsLeftOut).toEqual([{ count: 1, tools: [{ name: "bash", count: 1 }] }])
  })
})

describe("archiving, unarchiving and renaming a managed session", () => {
  it("keeps managing a session the Main archives, and ends one the owner archives", async () => {
    const { sessions, ended } = world()
    await sessions.entrust("a", "s1")
    await sessions.entrust("a", "s2")
    await sessions.archiveByMain("a", "s1", () => sessions.archived("s1"))
    expect(sessions.get("s1")).toMatchObject({ archived: true })
    await sessions.archived("s2")
    expect(ended).toEqual(["s2 archive"])
    await expect(sessions.archiveByMain("a", "s1", async () => {})).rejects.toThrow(
      'session "s1" is already archived',
    )
    await expect(sessions.archiveByMain("a", "s3", async () => {})).rejects.toThrow("not managed")
  })

  it("forgets the Main's mark when the archive fails, so a later archive by the owner ends it", async () => {
    const { sessions, ended } = world()
    await sessions.entrust("a", "s1")
    await expect(
      sessions.archiveByMain("a", "s1", async () => {
        throw new Error("denied")
      }),
    ).rejects.toThrow("denied")
    expect(sessions.get("s1")?.archived).toBeUndefined()
    await sessions.archived("s1")
    expect(ended).toEqual(["s1 archive"])
  })

  it("drops the archived mark on any unarchive, and renames the label", async () => {
    const { sessions } = world()
    await sessions.entrust("a", "s1")
    await sessions.archiveByMain("a", "s1", async () => {})
    await sessions.unarchived("s1")
    await sessions.unarchived("s9")
    expect(sessions.get("s1")?.archived).toBeUndefined()
    await sessions.relabel("a", "s1", "New")
    expect(sessions.get("s1")?.label).toBe("New")
  })
})

describe("the Main's forks", () => {
  it("knows a bot forks while its fork call runs, and not after", async () => {
    const forks = createMainForks()
    let seen: readonly boolean[] = []
    await forks.during("a", async () => {
      seen = [forks.forking("a"), forks.forking("b")]
    })
    expect(seen).toEqual([true, false])
    expect(forks.forking("a")).toBe(false)
    await expect(
      forks.during("a", async () => {
        throw new Error("no")
      }),
    ).rejects.toThrow("no")
    expect(forks.forking("a")).toBe(false)
  })
})

const managed = (extra: Partial<BotManagedSession> = {}): BotManagedSession => ({
  botId: "a",
  sessionId: "s1",
  target: { kind: "bot" },
  answerer: "main",
  origin: "main",
  label: "Sum",
  since: 1,
  ...extra,
})

describe("goal ends in notices", () => {
  const cases: [SessionNoticeEvent, string][] = [
    [
      { kind: "turn", turn: { phase: "completed" }, goal: { phase: "complete" }, presented: 1 },
      "turn completed; goal complete; presented 1 file; fetch it with session_fetch. Read it with session_read.",
    ],
    [
      { kind: "turn", turn: { phase: "completed" }, goal: { phase: "blocked", reason: "Stuck." } },
      "turn completed; goal blocked: Stuck. Read it with session_read.",
    ],
    [{ kind: "goal", goal: { phase: "complete" } }, "goal complete. Read it with session_read."],
    [
      { kind: "goal", goal: { phase: "blocked", reason: "Out of\nrounds." } },
      "goal blocked: Out of rounds. Read it with session_read.",
    ],
  ]
  it.each(cases)("words %j", (event, words) => {
    expect(sessionNotice(managed(), event).text).toBe(`[session] "Sum" (s1) — ${words}`)
  })

  const setup = () => {
    const told: string[] = []
    const follow = createManagedFollow({
      managed: (sessionId) => (sessionId === "s1" ? managed() : undefined),
      turn: () => ({
        turn: 1,
        open: false,
        carried: false,
        inputs: ["owner"],
        peerMessages: [],
        outsiders: [],
      }),
      tell: (session, event) => told.push(`${session.sessionId} ${JSON.stringify(event)}`),
    })
    const event = (type: string, data: unknown) => follow.sessionEvent("s1", { type, data })
    const goal = (operation: string, phase: string, blockedReason?: unknown) =>
      event("goal/change", {
        kind: "goal/change",
        version: 1,
        operation,
        goal: { id: "g1", revision: 2, objective: "Ship", phase, maxGoalRounds: 3, blockedReason },
        roundsStarted: 1,
        createdAt: 1,
        updatedAt: 2,
      })
    return { told, follow, event, goal }
  }

  it("adds a goal that ends in a turn to the turn's end, and tells one that ends outside a turn alone", () => {
    const { told, event, goal } = setup()
    event("turn/start", { turn: 1 })
    goal("pause", "paused")
    goal("complete", "complete")
    event("turn/end", { turn: 1, reason: { kind: "completed" } })
    goal("block", "blocked", { code: "round-limit", message: "Out of rounds." })
    expect(told).toEqual([
      's1 {"kind":"turn","turn":{"phase":"completed"},"goal":{"phase":"complete"}}',
      's1 {"kind":"goal","goal":{"phase":"blocked","reason":"Out of rounds."}}',
    ])
  })

  it("leaves out the goal changes the Main makes itself", async () => {
    const { told, follow, goal } = setup()
    await follow.ownGoalChange("s1", async () => {
      goal("complete", "complete")
    })
    goal("complete", "complete")
    expect(told).toEqual(['s1 {"kind":"goal","goal":{"phase":"complete"}}'])
  })
})

describe("operating managed sessions", () => {
  const setup = (options: FakeOperatorOptions = {}) => {
    const w = world()
    const op = fakeOperator(options)
    const transcripts = new Map<string, TranscriptMessage[]>()
    const fake = fakeSources(transcripts)
    const stopping: string[] = []
    const own: string[] = []
    const forks = createMainForks()
    const forkingSeen: boolean[] = []
    const gate = workspaceGate()
    let running = new Set<string>()
    let route: OperatorRoute = { via: "main" }
    op.options.during = (method) => {
      if (method === "fork") forkingSeen.push(forks.forking("a"))
    }
    const tools = createManagedTools({
      refusal: () => undefined,
      sessions: w.sessions,
      models: () => ({ main: { kind: "profile-default" }, delegates: [] }),
      create: async () => "s1",
      createInWorkspace: async () => "ws2",
      workspaces: () => [],
      workspace: gate.gate,
      hostTrafficRefusal: () => undefined,
      route: () => route,
      attachments: async () => [],
      operator: op.operator,
      forks,
      commands: ["compact"],
      sources: fake.sources,
      fastMode: fakeFastMode(),
      fetch: async () => ({ path: "/x", name: "x", bytes: 0, sha256: "0".repeat(64) }),
      now: () => 0,
      activity: (sessionId) => (running.has(sessionId) ? "running" : "idle"),
      interactions: () => [],
      waits: () => [],
      answer: async () => ({ accepted: true }),
      stop: () => {},
      follow: {
        stopping: (sessionId) => stopping.push(sessionId),
        async ownGoalChange(sessionId, change) {
          own.push(sessionId)
          return change()
        },
      },
    })
    for (const id of ["s1", "s2", "ws1"]) fake.projections.set(id, {})
    const run = async (tool: Parameters<typeof tools.call>[2]["tool"], args: unknown) => {
      const response = await tools.call(
        "a",
        "t",
        { agentId: "m", tool, args },
        new AbortController().signal,
      )
      expectLosslessJson(response.data)
      return response
    }
    return {
      ...w,
      ...fake,
      ...op,
      run,
      stopping,
      own,
      forkingSeen,
      transcripts,
      gate,
      runs: (ids: readonly string[]) => {
        running = new Set(ids)
      },
      routeAs: (next: OperatorRoute) => {
        route = next
      },
    }
  }
  const target = (sessionId: string) => ({ botId: "a", sessionId, route: { via: "main" } })
  const inbox = (items: readonly { id: string; principal?: unknown }[]) => ({
    inbox: {
      "next-turn": items.map((item) => ({
        id: item.id,
        content: text("queued"),
        source:
          item.principal === undefined
            ? { kind: "user" }
            : { kind: "user", principal: item.principal },
      })),
      "next-step": [],
    },
  })

  it("changes only the queued messages this bot sent", async () => {
    const h = setup()
    await h.sessions.entrust("a", "s2")
    h.projections.set(
      "s2",
      inbox([
        { id: "q1" },
        { id: "q2", principal: { kind: "dsh-bot", botId: "a", via: "peer" } },
        { id: "q3", principal: { kind: "dsh-bot", botId: "b", via: "main" } },
      ]),
    )
    await expect(
      h.run("session_queue", { session_id: "s2", item_id: "q1", action: "remove" }),
    ).rejects.toThrow('item_id: "q1" was sent by your owner; you change only the messages you sent')
    await expect(
      h.run("session_queue", { session_id: "s2", item_id: "q3", action: "remove" }),
    ).rejects.toThrow("was sent by someone else")
    await expect(
      h.run("session_queue", { session_id: "s2", item_id: "q9", action: "remove" }),
    ).rejects.toThrow('item_id: "q9" is not waiting in the queue of this session')
    await expect(
      h.run("session_queue", { session_id: "s2", item_id: "q2", action: "edit" }),
    ).rejects.toThrow("message: needed with edit")
    await expect(
      h.run("session_queue", { session_id: "s2", item_id: "q2", action: "steer", message: "x" }),
    ).rejects.toThrow("message: goes only with edit")
    const edited = await h.run("session_queue", {
      session_id: "s2",
      item_id: "q2",
      action: "edit",
      message: "Better",
    })
    expect(edited.text).toBe("Edited queued message q2 of session s2.")
    await h.run("session_queue", { session_id: "s2", item_id: "q2", action: "steer" })
    expect(h.calls).toEqual([
      {
        method: "updateQueue",
        request: { ...target("s2"), itemId: "q2", action: { kind: "edit", text: "Better" } },
      },
      {
        method: "updateQueue",
        request: { ...target("s2"), itemId: "q2", action: { kind: "steer" } },
      },
    ])
  })

  it("continues a stopped turn, and says why DSH would not", async () => {
    const h = setup()
    await h.sessions.entrust("a", "s2")
    const continued = await h.run("session_continue", { session_id: "s2" })
    expect(continued.text).toContain("Continued session s2")
    expect(h.calls).toEqual([{ method: "continueTurn", request: target("s2") }])
    const busy = Object.assign(new Error("generation continuation is unavailable"), {
      isDSHRemoteError: true,
      code: "session/agent-busy",
      details: { reason: "NO_CONTINUABLE_FAILURE_OR_PENDING_INPUT" },
    })
    const refused = setup({ fail: busy })
    await refused.sessions.entrust("a", "s2")
    await expect(refused.run("session_continue", { session_id: "s2" })).rejects.toThrow(
      "DSH did not continue session s2: it has no failed turn to continue, or a message already waits for it",
    )
  })

  it("archives a session and keeps managing it, refusing to make it run until it is unarchived", async () => {
    const h = setup()
    await h.sessions.entrust("a", "s2")
    h.runs(["s2"])
    h.options.during = (method) => {
      if (method === "archive") void h.sessions.archived("s2")
    }
    const archived = await h.run("session_archive", { session_id: "s2" })
    expect(archived.text).toContain("Archived session s2")
    expect(h.stopping).toEqual(["s2"])
    expect(h.ended).toEqual([])
    expect(h.sessions.get("s2")).toMatchObject({ archived: true })
    const listed = await h.run("session_list", {})
    expect(listed.text).toContain(
      "- s2: handed over by your owner; questions answered by you; archived",
    )
    for (const [tool, args] of [
      ["session_send", { session_id: "s2", message: "hi" }],
      ["session_continue", { session_id: "s2" }],
      ["session_queue", { session_id: "s2", item_id: "q1", action: "remove" }],
      ["session_goal", { session_id: "s2", action: "create", objective: "x" }],
      ["session_command", { session_id: "s2", line: "/compact" }],
    ] as const) {
      await expect(h.run(tool, args)).rejects.toThrow(
        'session "s2" is archived; bring it back with session_unarchive first',
      )
    }
    await expect(h.run("session_archive", { session_id: "s2" })).rejects.toThrow(
      'session "s2" is already archived',
    )
    await h.run("session_unarchive", { session_id: "s2" })
    expect(h.sessions.get("s2")?.archived).toBeUndefined()
    await expect(h.run("session_unarchive", { session_id: "s2" })).rejects.toThrow(
      'session "s2" is not one you archived',
    )
    expect(h.calls.map((entry) => entry.method)).toEqual(["archive", "unarchive"])
  })

  it("forks at a message session_read shows into a session it manages like the first", async () => {
    const h = setup({ forked: "s3" })
    await h.sessions.start("a", "s2", { target: { kind: "bot" }, answerer: "owner", label: "A" })
    h.transcripts.set("s2", [
      message("u1", "user", text("Go.")),
      message("a1", "assistant", text("Went.")),
    ])
    const events: LoggedEvent[] = [
      { type: "turn/start", seq: 0, time: 1, data: { turn: 1 } },
      { type: "user/message", seq: 1, time: 1, data: { id: "u1", content: text("Go.") } },
      { type: "assistant/message", seq: 2, time: 2, data: { message: { id: "a1" } } },
    ]
    h.logs.set("s2", events)
    await expect(
      h.run("session_fork", { session_id: "s2", at_message: "zz", title: "B" }),
    ).rejects.toThrow('at_message: "zz" is not a message session_read shows in this session')
    const forked = await h.run("session_fork", { session_id: "s2", at_message: "u1", title: "B" })
    expect(forked.text).toBe(
      'Forked session s2 into session s3 "B"; you manage it, and it waits for your message (session_send).',
    )
    expect(h.calls).toEqual([
      { method: "fork", request: { ...target("s2"), atSeq: 1 } },
      { method: "rename", request: { ...target("s3"), title: "B" } },
    ])
    expect(h.forkingSeen).toEqual([true])
    expect(h.sessions.get("s3")).toMatchObject({
      target: { kind: "bot" },
      answerer: "owner",
      origin: "main",
      label: "B",
    })
  })

  it("forks a Workspace session into its Workspace, and says what went wrong after DSH forked", async () => {
    const h = setup({ forked: "ws2" })
    await h.sessions.entrust("a", "ws1")
    await h.run("session_fork", { session_id: "ws1", title: "B" })
    expect(h.calls[0]).toEqual({ method: "fork", request: target("ws1") })
    expect(h.sessions.get("ws2")).toMatchObject({
      target: { kind: "workspace", workspaceId: "w1" },
      answerer: "owner",
    })
    const lost = setup({ forked: "elsewhere" })
    await lost.sessions.entrust("a", "ws1")
    await expect(lost.run("session_fork", { session_id: "ws1", title: "B" })).rejects.toThrow(
      "DSH forked session ws1 into session elsewhere, but you cannot manage it: ",
    )
  })

  it("renames a session in DSH and in what the Main sees", async () => {
    const h = setup()
    await h.sessions.entrust("a", "s2")
    const renamed = await h.run("session_rename", { session_id: "s2", title: "Next" })
    expect(renamed.text).toBe('Renamed session s2 to "Next".')
    expect(h.calls).toEqual([{ method: "rename", request: { ...target("s2"), title: "Next" } }])
    expect(h.sessions.get("s2")?.label).toBe("Next")
  })

  it("sets a goal and changes it by the id and revision session_read shows", async () => {
    const h = setup({ goal: { kind: "created", ref: { id: "g1", revision: 1 } } })
    await h.sessions.entrust("a", "ws1")
    const created = await h.run("session_goal", {
      session_id: "ws1",
      action: "create",
      objective: "Ship",
      max_rounds: 4,
    })
    expect(created.text).toBe("Set goal g1 (revision 1) in session ws1.")
    await expect(
      h.run("session_goal", { session_id: "ws1", action: "pause", goal_id: "g1" }),
    ).rejects.toThrow("revision")
    await expect(
      h.run("session_goal", { session_id: "ws1", action: "edit", goal_id: "g1", revision: 1 }),
    ).rejects.toThrow("give objective or max_rounds")
    await expect(
      h.run("session_goal", { session_id: "ws1", action: "create", objective: "x", goal_id: "g1" }),
    ).rejects.toThrow("Unrecognized key")
    h.options.goal = {
      kind: "changed",
      goal: {
        id: "g1",
        revision: 2,
        objective: "Ship",
        phase: "paused",
        rounds: 1,
        maxRounds: 4,
      },
    }
    const paused = await h.run("session_goal", {
      session_id: "ws1",
      action: "pause",
      goal_id: "g1",
      revision: 1,
    })
    expect(paused.text).toBe("Goal g1 (revision 2) of session ws1 is now paused.")
    h.options.goal = { kind: "cleared", ref: { id: "g1", revision: 3 } }
    const cleared = await h.run("session_goal", {
      session_id: "ws1",
      action: "clear",
      goal_id: "g1",
      revision: 2,
    })
    expect(cleared.text).toBe("Cleared goal g1 of session ws1.")
    expect(h.calls.map((entry) => entry.request)).toEqual([
      { ...target("ws1"), change: { kind: "create", objective: "Ship", maxRounds: 4 } },
      { ...target("ws1"), change: { kind: "pause", ref: { id: "g1", revision: 1 } } },
      { ...target("ws1"), change: { kind: "clear", ref: { id: "g1", revision: 2 } } },
    ])
    expect(h.own).toEqual(["ws1", "ws1", "ws1"])
  })

  it("sets, edits or resumes a goal only in a Workspace session, but may pause, complete or clear one in its own", async () => {
    const h = setup({ goal: { kind: "cleared", ref: { id: "g1", revision: 3 } } })
    await h.sessions.entrust("a", "s2")
    h.gate.outsiders()
    for (const args of [
      { action: "create", objective: "Ship" },
      { action: "edit", goal_id: "g1", revision: 1, objective: "Ship" },
      { action: "resume", goal_id: "g1", revision: 1 },
    ]) {
      await expect(h.run("session_goal", { session_id: "s2", ...args })).rejects.toThrow(
        'a session of your own (target "bot") cannot mark its goal done by itself, so you set, edit or resume a goal only in a Workspace session; give a session of your own its work with session_send',
      )
    }
    expect(h.calls).toEqual([])
    for (const action of ["pause", "complete", "clear"]) {
      await h.run("session_goal", { session_id: "s2", action, goal_id: "g1", revision: 1 })
    }
    expect(h.calls.map((entry) => entry.request)).toEqual(
      ["pause", "complete", "clear"].map((kind) => ({
        ...target("s2"),
        change: { kind, ref: { id: "g1", revision: 1 } },
      })),
    )
    expect(h.gate.opened).toEqual([])
  })

  it("sets, edits or resumes no goal for a peer's request, but may pause or clear one", async () => {
    const h = setup({ goal: { kind: "cleared", ref: { id: "g1", revision: 3 } } })
    h.routeAs({ via: "peer", peerMessages: ["p_1"] })
    await h.sessions.entrust("a", "s2")
    for (const args of [
      { action: "create", objective: "Ship" },
      { action: "edit", goal_id: "g1", revision: 1, objective: "Ship" },
      { action: "resume", goal_id: "g1", revision: 1 },
    ]) {
      await expect(h.run("session_goal", { session_id: "s2", ...args })).rejects.toThrow(
        "a goal keeps the session working on its own, so you set one only for your owner, not for a peer's request",
      )
    }
    await h.run("session_goal", { session_id: "s2", action: "clear", goal_id: "g1", revision: 2 })
    expect(h.calls.map((entry) => entry.method)).toEqual(["goal"])
  })

  it("runs only the commands bot-core allows and returns how they went", async () => {
    const h = setup({ command: { kind: "success", text: "Compacted." } })
    await h.sessions.entrust("a", "s2")
    await expect(h.run("session_command", { session_id: "s2", line: "compact" })).rejects.toThrow(
      "line: write a command line, such as /compact",
    )
    await expect(h.run("session_command", { session_id: "s2", line: "/review x" })).rejects.toThrow(
      "line: /review is not a command you may run; you may run /compact",
    )
    const ran = await h.run("session_command", { session_id: "s2", line: "/compact now" })
    expect(ran).toEqual({
      text: "/compact succeeded: Compacted.",
      data: { command: "compact", result: { kind: "success", text: "Compacted." } },
    })
    expect(h.calls).toEqual([
      { method: "command", request: { ...target("s2"), line: "/compact now" } },
    ])
    h.options.command = { kind: "error", text: "Nothing to compact." }
    expect((await h.run("session_command", { session_id: "s2", line: "/compact" })).text).toBe(
      "/compact failed: Nothing to compact.",
    )
    h.options.command = { kind: "unknown" }
    await expect(h.run("session_command", { session_id: "s2", line: "/compact" })).rejects.toThrow(
      "line: /compact is not a command of this session",
    )
  })

  it("asks the owner for every operation on a Workspace session in a turn someone else wrote in", async () => {
    const h = setup({ forked: "ws2" })
    await h.sessions.entrust("a", "ws1")
    h.gate.outsiders()
    for (const [tool, args] of [
      ["session_queue", { session_id: "ws1", item_id: "q1", action: "remove" }],
      ["session_continue", { session_id: "ws1" }],
      ["session_archive", { session_id: "ws1" }],
      ["session_fork", { session_id: "ws1", title: "B" }],
      ["session_rename", { session_id: "ws1", title: "B" }],
      ["session_goal", { session_id: "ws1", action: "create", objective: "x" }],
      ["session_command", { session_id: "ws1", line: "/compact" }],
    ] as const) {
      const pending = h.run(tool, args)
      await h.gate.answer("reject")
      await expect(pending).rejects.toThrow("your owner declined")
    }
    expect(h.gate.opened.map((card) => card.detail?.en.split("\n")[0])).toEqual([
      "- **Operation**: Remove queued message q1",
      "- **Operation**: Continue its failed turn",
      "- **Operation**: Archive it (what it runs stops)",
      '- **Operation**: Fork it into a new session "B"',
      '- **Operation**: Rename it to "B"',
      "- **Operation**: Set a goal (it keeps working round after round)",
      "- **Operation**: Run /compact",
    ])
    expect(h.calls).toEqual([])
  })

  it("asks once for a fork and holds the approval while the fork runs", async () => {
    const h = setup({ forked: "ws2" })
    await h.sessions.entrust("a", "ws1")
    h.gate.outsiders()
    const held: boolean[] = []
    h.options.during = () => held.push(h.gate.approved.approved("a"))
    const forked = h.run("session_fork", { session_id: "ws1", title: "B" })
    await h.gate.answer("allow-once")
    await forked
    expect(h.gate.opened).toHaveLength(1)
    expect(held).toEqual([true, true])
    expect(h.gate.approved.approved("a")).toBe(false)
    expect(h.sessions.get("ws2")?.target).toEqual({ kind: "workspace", workspaceId: "w1" })
  })

  it("refuses what would fail anyway before it asks", async () => {
    const h = setup()
    await h.sessions.entrust("a", "ws1")
    h.gate.outsiders()
    await expect(h.run("session_unarchive", { session_id: "ws1" })).rejects.toThrow(
      "not one you archived",
    )
    await expect(
      h.run("session_queue", { session_id: "ws1", item_id: "q1", action: "edit" }),
    ).rejects.toThrow("message: needed with edit")
    await expect(h.run("session_command", { session_id: "ws1", line: "/review" })).rejects.toThrow(
      "not a command you may run",
    )
    h.routeAs({ via: "peer", peerMessages: [] })
    await expect(
      h.run("session_goal", { session_id: "ws1", action: "create", objective: "x" }),
    ).rejects.toThrow("not for a peer's request")
    await h.sessions.archiveByMain("a", "ws1", async () => {})
    await expect(h.run("session_continue", { session_id: "ws1" })).rejects.toThrow("archived")
    await expect(h.run("session_archive", { session_id: "ws1" })).rejects.toThrow(
      "already archived",
    )
    expect(h.gate.opened).toEqual([])
  })

  it("reads as many tool results as tools asks for", async () => {
    const h = setup()
    await h.sessions.entrust("a", "s2")
    h.transcripts.set("s2", [
      message("a1", "assistant", [...text("Run."), call("c1", "bash"), call("c2", "bash")]),
      result("t1", "c1"),
      result("t2", "c2"),
    ])
    const few = await h.run("session_read", { session_id: "s2", tools: 1 })
    expect(few.text).toContain("(1 tool result left out: bash; ask for more with tools)")
    const all = await h.run("session_read", { session_id: "s2" })
    expect(all.text).toContain("--- tool bash [t1]")
    await expect(h.run("session_read", { session_id: "s2", tools: 51 })).rejects.toThrow("tools")
  })
})
