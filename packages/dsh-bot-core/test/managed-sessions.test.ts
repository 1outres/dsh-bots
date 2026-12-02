import { Context, Service } from "@deepseek-ai/cordis"
import { describe, expect, it } from "vitest"
import { BOT_SERVICE, type BotSessionModelRequest } from "../src/contract"
import type { ManagedSessionRecord, RelayRecord } from "../src/host/managed/domain"
import { createManagedFollow } from "../src/host/managed/follow"
import { type SessionNoticeEvent, sessionNotice } from "../src/host/managed/notice"
import { createManagedPanel } from "../src/host/managed/panel"
import { createManagedSessions } from "../src/host/managed/sessions"
import { createManagedStore } from "../src/host/managed/store"
import { createManagedTools, type ManagedTools } from "../src/host/managed/tools"
import { renderTranscript, transcriptOf, transcriptTextOf } from "../src/host/managed/transcript"
import type { DshWait } from "../src/host/managed/waits"
import { delegateNamed, isDelegate, modelIdOf } from "../src/host/models/delegates"
import type {
  OperatorAttachment,
  OperatorMessage,
  OperatorRoute,
} from "../src/host/operator/contract"
import type { TranscriptMessage } from "../src/host/spoken-messages"
import {
  CALL_SESSION_TOOL,
  SESSION_TOOL_NAMES,
  SESSION_TOOLS_AVAILABLE,
  type SessionToolRequest,
} from "../src/internal"
import BotSessionTools from "../src/plugins/sessions"
import type { BotInteraction, BotInteractionAnswer } from "../src/shared/interactions"
import type { BotManagedSession } from "../src/shared/managed-sessions"
import type { BotModelChoice } from "../src/shared/models"
import type { BotWorkspaceGrant } from "../src/shared/workspaces"
import { expectLosslessJson } from "./support/lossless"
import { writeQueue } from "./support/storage"
import { toolPipeline } from "./support/tool-pipeline"

function memoryTable<V>() {
  const map = new Map<string, V>()
  return {
    map,
    get: (key: string) => map.get(key),
    entries: () => map.entries(),
    put: async (key: string, value: V) => {
      map.set(key, value)
    },
    delete: async (key: string) => map.delete(key),
  }
}

const sessionBot = (tools: ManagedTools) =>
  class SessionBot extends Service {
    constructor(ctx: Context) {
      super(ctx, BOT_SERVICE)
    }
    [SESSION_TOOLS_AVAILABLE](botId: string, token: string, agentId: string) {
      return tools.available(botId, token, agentId)
    }
    [CALL_SESSION_TOOL](botId: string, token: string, request: SessionToolRequest) {
      return tools.call(botId, token, request)
    }
  }

function world() {
  const table = memoryTable<ManagedSessionRecord>()
  const relays = memoryTable<RelayRecord>()
  const ended: string[] = []
  let now = 10
  const owners: Record<string, string> = {
    m: "a",
    m0: "a",
    s1: "a",
    s2: "a",
    run: "a",
    old: "a",
    t1: "b",
  }
  const members: Record<string, string> = { ws1: "w1", ws2: "w1", ws3: "w2" }
  const grants = new Set(["a/w1"])
  const sessions = createManagedSessions({
    store: createManagedStore({ queue: writeQueue(), managedSessions: table, relays }),
    botOfSession: (sessionId) => owners[sessionId],
    workspaceOfSession: (sessionId) => members[sessionId],
    granted: (botId, workspaceId) => grants.has(`${botId}/${workspaceId}`),
    mainOf: (botId) => (botId === "a" ? "m" : undefined),
    pastMain: (sessionId) => sessionId === "m0",
    isScheduleRun: (sessionId) => sessionId === "run",
    archived: (sessionId) => sessionId === "old",
    ended: async (session, by) => {
      ended.push(`${session.sessionId} ${by}`)
    },
    now: () => (now += 1),
  })
  return { table, relays, sessions, ended, grants }
}

describe("managed sessions", () => {
  it("manages only the bot's own sessions besides its Main, a schedule run's and archived ones", () => {
    const { sessions } = world()
    const problem = (botId: string, sessionId: string) => {
      const found = sessions.targetOf(botId, sessionId)
      return "problem" in found ? found.problem : undefined
    }
    expect(sessions.targetOf("a", "s1")).toEqual({ target: { kind: "bot" } })
    expect(problem("a", "m")).toMatch("Main session")
    expect(problem("a", "m0")).toMatch("former Main")
    expect(problem("a", "run")).toMatch("scheduled run")
    expect(problem("a", "old")).toMatch("archived")
    expect(problem("a", "t1")).toMatch("not a session of this bot")
  })

  it("manages a DSH Workspace's session only for a bot the Workspace is granted to", () => {
    const { sessions } = world()
    const problem = (botId: string, sessionId: string) => {
      const found = sessions.targetOf(botId, sessionId)
      return "problem" in found ? found.problem : undefined
    }
    expect(sessions.targetOf("a", "ws1")).toEqual({
      target: { kind: "workspace", workspaceId: "w1" },
    })
    expect(problem("b", "ws1")).toMatch('Workspace "w1" is not granted to this bot')
    expect(problem("a", "ws3")).toMatch('Workspace "w2" is not granted')
    expect(problem("a", "elsewhere")).toMatch("neither a session of this bot nor")
  })

  it("hands a Workspace session over with the owner answering, and ends it when the grant goes", async () => {
    const { sessions, ended } = world()
    await expect(sessions.entrust("a", "ws1")).resolves.toMatchObject({
      target: { kind: "workspace", workspaceId: "w1" },
      answerer: "owner",
      origin: "owner",
    })
    await expect(sessions.entrust("b", "ws1")).rejects.toThrow("not granted")
    await expect(
      sessions.start("a", "s2", {
        target: { kind: "workspace", workspaceId: "w1" },
        answerer: "owner",
        label: "x",
      }),
    ).rejects.toThrow("does not run where it was started for")
    await sessions.start("a", "ws2", {
      target: { kind: "workspace", workspaceId: "w1" },
      answerer: "main",
      label: "Fix",
    })
    await sessions.entrust("a", "s1")
    await sessions.grantEnded("a", "w1", "revoked")
    expect(ended).toEqual(["ws1 revoked", "ws2 revoked"])
    expect(sessions.list().map((session) => session.sessionId)).toEqual(["s1"])
  })

  it("hands a session over with the target's default answerer and tells the Main when the owner takes it back", async () => {
    const { sessions, ended } = world()
    const entrusted = await sessions.entrust("a", "s1")
    expect(entrusted).toEqual({
      botId: "a",
      sessionId: "s1",
      target: { kind: "bot" },
      answerer: "main",
      origin: "owner",
      since: 11,
    })
    await expect(sessions.entrust("a", "s1")).rejects.toThrow("already managed")
    await expect(sessions.setAnswerer("a", "s1", "owner")).resolves.toMatchObject({
      answerer: "owner",
    })
    await expect(sessions.setAnswerer("b", "s1", "main")).rejects.toThrow("not managed")
    await sessions.release("a", "s1", "owner")
    expect(ended).toEqual(["s1 owner"])
    expect(sessions.get("s1")).toBeUndefined()
  })

  it("does not tell the Main of its own release, and ends a management when the session is archived", async () => {
    const { sessions, ended } = world()
    await sessions.start("a", "s1", { target: { kind: "bot" }, answerer: "owner", label: "Task" })
    await sessions.entrust("a", "s2")
    await sessions.release("a", "s1", "main")
    await sessions.archived("s2")
    await sessions.archived("s2")
    expect(ended).toEqual(["s2 archive"])
    expect(sessions.list()).toEqual([])
  })

  it("forgets the sessions of deleted bots", async () => {
    const { sessions, table } = world()
    await sessions.entrust("a", "s1")
    await sessions.entrust("b", "t1")
    await sessions.purge((botId) => botId === "b")
    expect([...table.map.keys()]).toEqual(["t1"])
  })

  it("keeps a peer's relay only for a session the bot manages, and drops it when the management ends", async () => {
    const { sessions, relays } = world()
    const relay = (sessionId: string, botId = "a"): RelayRecord => ({
      botId,
      sessionId,
      peerMessages: ["p_1"],
    })
    await expect(sessions.recordRelay("r0", relay("s1"))).rejects.toThrow("not managed")
    await sessions.entrust("a", "s1")
    await sessions.entrust("a", "s2")
    await sessions.entrust("b", "t1")
    await expect(sessions.recordRelay("r0", relay("s1", "b"))).rejects.toThrow("not managed")
    await sessions.recordRelay("r1", relay("s1"))
    await sessions.recordRelay("r2", relay("s2"))
    await sessions.recordRelay("r3", relay("t1", "b"))
    expect(sessions.relayOf("r1")).toEqual(relay("s1"))
    await sessions.release("a", "s1", "main")
    expect(sessions.relayOf("r1")).toBeUndefined()
    await sessions.dropRelay("r2")
    await sessions.dropRelay("r2")
    expect([...relays.map.keys()]).toEqual(["r3"])
    await sessions.purge((botId) => botId === "a")
    expect([...relays.map.keys()]).toEqual([])
  })

  it("refuses the owner's input that is not an id or an answerer, and bots that are not listed", async () => {
    const { sessions } = world()
    const panel = createManagedPanel({ sessions, listed: (botId) => botId === "a" })
    await expect(panel.entrust("a", "../x")).rejects.toThrow("sessionId is invalid")
    await expect(panel.entrust("b", "t1")).rejects.toThrow('bot "b" does not exist')
    await panel.entrust("a", "s1")
    await expect(panel.setAnswerer("a", "s1", "anyone")).rejects.toThrow("answerer must be")
    await expect(panel.release("a", "s1")).resolves.toEqual({ sessions: [] })
  })
})

const session = (extra: Partial<BotManagedSession> = {}): BotManagedSession => ({
  botId: "a",
  sessionId: "s1",
  target: { kind: "bot" },
  answerer: "main",
  origin: "main",
  label: "Sum",
  since: 1,
  ...extra,
})

describe("session notices", () => {
  const cases: [SessionNoticeEvent, string][] = [
    [{ kind: "turn", turn: { phase: "completed" } }, "turn completed. Read it with session_read."],
    [
      { kind: "turn", turn: { phase: "failed", message: "rate\nlimited" } },
      "turn failed: rate limited. Read it with session_read.",
    ],
    [{ kind: "turn", turn: { phase: "cancelled", by: "user" } }, "turn cancelled."],
    [
      { kind: "waiting", interaction: "question", answerer: "main" },
      "waiting for an answer to a question; you answer it with session_answer (see session_read).",
    ],
    [
      { kind: "waiting", interaction: "plan-review", answerer: "owner" },
      "waiting for a plan review; your owner answers it in the Web UI.",
    ],
    [
      { kind: "released", by: "owner" },
      "your owner took this session back; you no longer manage it.",
    ],
    [{ kind: "released", by: "archive" }, "archived by your owner; you no longer manage it."],
    [
      { kind: "released", by: "revoked" },
      "your owner withdrew your access to its Workspace; you no longer manage it.",
    ],
    [
      { kind: "released", by: "workspace-removed" },
      "its Workspace was removed from DSH; you no longer manage it.",
    ],
    [
      { kind: "waiting", interaction: "approval", answerer: "main" },
      "waiting for an approval; your owner answers it in the Web UI.",
    ],
  ]
  it.each(cases)("words %j", (event, text) => {
    expect(sessionNotice(session(), event).text).toBe(`[session] "Sum" (s1) — ${text}`)
  })

  it("names the Workspace of a Workspace session", () => {
    expect(
      sessionNotice(session({ target: { kind: "workspace", workspaceId: "w1" } }), {
        kind: "turn",
        turn: { phase: "completed" },
      }).text,
    ).toBe('[session] "Sum" (s1, Workspace w1) — turn completed. Read it with session_read.')
  })

  it("names a session without a label by its id only, and keeps the summary to one line", () => {
    const notice = sessionNotice(session({ label: undefined }), {
      kind: "turn",
      turn: { phase: "failed", message: "x".repeat(300) },
    })
    expect(notice.text.startsWith("[session] (s1) — turn failed: x")).toBe(true)
    expect(notice.summary.length).toBe(120)
  })
})

describe("following managed sessions", () => {
  const setup = () => {
    const told: string[] = []
    const follow = createManagedFollow({
      managed: (sessionId) => (sessionId === "s1" ? session() : undefined),
      peerOrigin: () => undefined,
      tell: (managed, event) => told.push(`${managed.sessionId} ${JSON.stringify(event)}`),
    })
    const end = (sessionId: string, reason: unknown) =>
      follow.sessionEvent(sessionId, { type: "turn/end", data: { turn: 1, reason } })
    return { told, follow, end }
  }

  it("tells every live turn end of a managed session, not a closer written after the fact", () => {
    const { told, end, follow } = setup()
    end("s1", { kind: "completed" })
    end("s1", { kind: "error", error: { message: "boom" } })
    end("s1", { kind: "interrupted" })
    end("s2", { kind: "completed" })
    follow.sessionEvent("s1", { type: "turn/start", data: {} })
    expect(told).toEqual([
      's1 {"kind":"turn","turn":{"phase":"completed"}}',
      's1 {"kind":"turn","turn":{"phase":"failed","message":"boom"}}',
    ])
  })

  it("leaves out the cancellation the Main session asked for, once", () => {
    const { told, end, follow } = setup()
    follow.stopping("s1")
    end("s1", { kind: "aborted", reason: { kind: "user" } })
    end("s1", { kind: "aborted", reason: { kind: "user" } })
    expect(told).toEqual(['s1 {"kind":"turn","turn":{"phase":"cancelled","by":"user"}}'])
  })

  it("tells a question or plan review that opens with who answers it, never an approval", () => {
    const { told, follow } = setup()
    follow.opened("s1", { id: "i1", kind: "question", questions: [] })
    follow.opened("s1", {
      id: "i2",
      kind: "approval",
      question: { en: "?" },
      actions: ["allow-once"],
      delegated: false,
    } as never)
    follow.opened("s2", { id: "i3", kind: "plan-review", question: "ok?", plan: "p" })
    expect(told).toEqual(['s1 {"kind":"waiting","interaction":"question","answerer":"main"}'])
  })
})

describe("transcripts", () => {
  const message = (
    id: string,
    role: string,
    source: TranscriptMessage["source"],
    content: TranscriptMessage["content"],
  ): TranscriptMessage => ({ id, role, source, content })
  const whole = (text: string) => ({
    text,
    offset: 0,
    end: [...text].length,
    total: [...text].length,
  })
  const messages = [
    message("u1", "user", { kind: "user" }, [{ type: "text", text: "hello" }]),
    message("c1", "user", { kind: "agent-instructions", form: "instructions" }, [
      { type: "text", text: "AGENTS.md" },
    ]),
    message("r1", "user", { kind: "bot-main-relay", form: "relay" }, [
      { type: "text", text: "Your Main session sent a message:" },
      { type: "text", text: "Add 1 and 2." },
    ]),
    message("a1", "assistant", { kind: "model" }, [
      { type: "text", text: "Adding." },
      { type: "tool-call", name: "bash" },
    ]),
    message("t1", "tool", { kind: "tool" }, [{ type: "text", text: "3" }]),
    message("n1", "user", { kind: "bot-schedule", form: "notice", summary: "a notice" }, [
      { type: "text", text: "long notice" },
    ]),
    message("a2", "assistant", { kind: "model" }, [{ type: "text", text: "3" }]),
  ]

  it("reads the Main's prompt by its principal, the owner's by none, and an old relay without its lead", () => {
    const said = transcriptOf(
      [
        message("u1", "user", { kind: "user" }, [{ type: "text", text: "hello" }]),
        message(
          "p1",
          "user",
          { kind: "user", principal: { kind: "dsh-bot", botId: "a", via: "main" } },
          [{ type: "text", text: "Add 1 and 2." }],
        ),
        message(
          "p2",
          "user",
          { kind: "user", principal: { kind: "dsh-bot", botId: "a", via: "peer" } },
          [{ type: "text", text: "For Nova." }],
        ),
        message("r1", "user", { kind: "bot-peer-relay", form: "relay" }, [
          { type: "text", text: 'Your Main session sent a message for peer bot "Nova":' },
          { type: "text", text: "Old." },
        ]),
      ],
      { limit: 10 },
    ).entries
    expect(said.map((entry) => [entry.speaker, entry.page.text])).toEqual([
      ["owner", "hello"],
      ["main", "Add 1 and 2."],
      ["main", "For Nova."],
      ["main", "Old."],
    ])
  })

  it("keeps what people and the model wrote, the newest ones, and ends at the last message", () => {
    expect(transcriptOf(messages, { limit: 3 })).toStrictEqual({
      entries: [
        { id: "a1", speaker: "assistant", page: whole("Adding.\n[called: bash]") },
        { id: "n1", speaker: "notice", page: whole("a notice") },
        { id: "a2", speaker: "assistant", page: whole("3") },
      ],
      omitted: 2,
      cursor: "a2",
    })
    expect(transcriptOf(messages, { after: "u1", limit: 1 }).entries).toStrictEqual([
      { id: "a2", speaker: "assistant", page: whole("3") },
    ])
    expect(transcriptOf(messages, { after: "a2", limit: 5 })).toStrictEqual({
      entries: [],
      omitted: 0,
      cursor: "a2",
    })
    expect(transcriptOf([], { limit: 5 })).toStrictEqual({ entries: [], omitted: 0 })
    expect(transcriptOf(messages.slice(0, 3), { limit: 5 }).entries.map((e) => e.speaker)).toEqual([
      "owner",
      "main",
    ])
  })

  it("refuses a cursor that is not a message of the session", () => {
    expect(() => transcriptOf(messages, { after: "x", limit: 5 })).toThrow("not a message")
  })

  it("counts what the limit left out in the singular and the plural", () => {
    const entries = [{ id: "a2", speaker: "assistant", page: whole("3") }] as const
    expect(renderTranscript("s2", { entries, omitted: 1, cursor: "a2" })).toBe(
      "(1 earlier message left out)\n--- session [a2]\n3",
    )
    expect(renderTranscript("s2", { entries, omitted: 2, cursor: "a2" })).toMatch(
      /^\(2 earlier messages left out\)/,
    )
  })

  it("cuts a long message at 2,000 characters and says how to read on", () => {
    const long = message("a3", "assistant", { kind: "model" }, [
      { type: "text", text: "😀".repeat(2500) },
    ])
    const transcript = transcriptOf([long], { limit: 5 })
    expect(transcript.entries).toStrictEqual([
      {
        id: "a3",
        speaker: "assistant",
        page: { text: "😀".repeat(2000), offset: 0, end: 2000, total: 2500, next: 2000 },
      },
    ])
    expect(renderTranscript("s2", transcript)).toBe(
      `--- session [a3]\n${"😀".repeat(2000)}… [cut: 500 more characters; read on with session_read session_id="s2" message_id="a3" offset=2000]`,
    )
  })

  it("finds one message by its id, as the transcript shows it", () => {
    expect(transcriptTextOf(messages, "r1")).toEqual({
      id: "r1",
      speaker: "main",
      text: "Add 1 and 2.",
    })
    expect(transcriptTextOf(messages, "t1")).toBeUndefined()
    expect(transcriptTextOf(messages, "x")).toBeUndefined()
  })
})

describe("delegate models", () => {
  const delegates: BotModelChoice[] = [
    { kind: "profile-default" },
    { kind: "fixed", provider: "p", model: "m", reasoningEffort: "high" },
    { kind: "fixed", provider: "p", model: "light" },
  ]
  it("names each choice by one id and finds it among the delegates", () => {
    expect(delegates.map(modelIdOf)).toEqual(["profile-default", "p/m@high", "p/light"])
    expect(delegateNamed(delegates, "p/m@high")).toEqual(delegates[1])
    expect(delegateNamed(delegates, "p/m")).toBeUndefined()
    expect(isDelegate(delegates, { kind: "fixed", provider: "p", model: "light" })).toBe(true)
    expect(isDelegate(delegates, { kind: "fixed", provider: "p", model: "m" })).toBe(false)
  })
})

describe("session tools", () => {
  const question: BotInteraction = {
    id: "q1",
    kind: "question",
    questions: [{ id: "a", question: "Which?", options: [{ label: "x" }], multiSelect: false }],
  }
  const grant: BotWorkspaceGrant = {
    botId: "a",
    workspaceId: "w1",
    agentPreset: "standard",
    permission: { sandbox: "workspace-write", approval: "ask" },
    model: { kind: "fixed", provider: "p", model: "big" },
    since: 1,
  }
  const setup = (delegates: readonly BotModelChoice[] = []) => {
    const w = world()
    const created: { title: string; model: BotSessionModelRequest }[] = []
    const inWorkspace: { workspaceId: string; title: string; model: BotModelChoice }[] = []
    let refused: string | undefined
    const waits = new Map<string, DshWait[]>()
    const sent: OperatorMessage[] = []
    const reads: { botId: string; paths: readonly string[] }[] = []
    let route: OperatorRoute = { via: "main" }
    const answered: { sessionId: string; answer: BotInteractionAnswer }[] = []
    const stopped: string[] = []
    const archived: string[] = []
    const stopping: string[] = []
    const open = new Map<string, BotInteraction[]>()
    const transcripts = new Map<string, TranscriptMessage[]>()
    const tools = createManagedTools({
      route: () => route,
      async attachments(botId, paths) {
        reads.push({ botId, paths })
        if (paths.includes("missing.txt")) throw new Error('attachments: "missing.txt": no file')
        return paths.map(
          (path): OperatorAttachment => ({ kind: "file", name: path, data: new Uint8Array() }),
        )
      },
      refusal: (_botId, token, agentId) =>
        token !== "t" ? "stale" : agentId === "m" ? undefined : "only in the Main session",
      sessions: w.sessions,
      models: () => ({ main: { kind: "profile-default" }, delegates }),
      async create(_botId, title, model) {
        created.push({ title, model })
        return "s1"
      },
      async createInWorkspace(granted, options) {
        inWorkspace.push({ workspaceId: granted.workspaceId, ...options })
        return "ws2"
      },
      workspaces: (botId) =>
        botId === "a"
          ? [{ grant, workspace: { workspaceId: "w1", title: "Site", path: "/tmp/site" } }]
          : [],
      authority: () => refused,
      waits: (sessionId) => waits.get(sessionId) ?? [],
      async prompt(message) {
        sent.push(message)
      },
      messages: async (sessionId) => transcripts.get(sessionId) ?? [],
      activity: (sessionId) => (sessionId === "s1" ? "running" : "idle"),
      interactions: (sessionId) => open.get(sessionId) ?? [],
      async answer(sessionId, _id, answer) {
        answered.push({ sessionId, answer })
        return { accepted: true }
      },
      stop: (sessionId) => stopped.push(sessionId),
      archive: async (sessionId) => {
        archived.push(sessionId)
      },
      follow: { stopping: (sessionId) => stopping.push(sessionId) },
    })
    const call = async (tool: SessionToolRequest["tool"], args: unknown, agentId = "m") => {
      const response = await tools.call("a", "t", { agentId, tool, args })
      expectLosslessJson(response.data)
      return response
    }
    const refuse = (reason: string | undefined) => {
      refused = reason
    }
    return {
      ...w,
      tools,
      call,
      created,
      inWorkspace,
      sent,
      reads,
      routeAs: (next: OperatorRoute) => {
        route = next
      },
      answered,
      stopped,
      archived,
      stopping,
      open,
      transcripts,
      waits,
      refuse,
    }
  }
  const said = (id: string, text: string): TranscriptMessage => ({
    id,
    role: "assistant",
    source: { kind: "model" },
    content: [{ type: "text", text }],
  })
  const toolResult = (id: string): TranscriptMessage => ({
    id,
    role: "tool",
    source: { kind: "tool" },
    content: [{ type: "text", text: "3" }],
  })

  it("is the Main session's only", async () => {
    const h = setup()
    expect(h.tools.available("a", "t", "m")).toBe(true)
    expect(h.tools.available("a", "t", "s1")).toBe(false)
    expect(h.tools.available("a", "old", "m")).toBe(false)
    await expect(h.call("session_list", {}, "s1")).rejects.toThrow("only in the Main session")
  })

  it("starts a session on the main model or a delegate, records it managed, then sends its instruction", async () => {
    const h = setup([{ kind: "fixed", provider: "p", model: "light" }])
    await expect(
      h.call("session_start", { target: "bot", title: "Sum", instruction: "go", model: "p/m" }),
    ).rejects.toThrow('"p/m" is not one of your delegate models: p/light')
    await expect(
      h.call("session_start", { target: "workspace", title: "Sum", instruction: "go" }),
    ).rejects.toThrow("target")
    await expect(
      h.call("session_start", { target: "elsewhere", title: "Sum", instruction: "go" }),
    ).rejects.toThrow("target")
    const started = await h.call("session_start", {
      target: "bot",
      title: "Sum",
      instruction: "Add 1 and 2.",
      model: "p/light",
    })
    expect(h.created).toEqual([
      {
        title: "Sum",
        model: { role: "delegate", choice: { kind: "fixed", provider: "p", model: "light" } },
      },
    ])
    expect(started.text).toContain("Started session s1")
    expect(h.sessions.get("s1")).toMatchObject({ origin: "main", answerer: "main", label: "Sum" })
    expect(h.sent).toEqual([
      {
        botId: "a",
        sessionId: "s1",
        route: { via: "main" },
        text: "Add 1 and 2.",
        attachments: [],
        mode: "queue",
      },
    ])
  })

  it("sends files of the bot's workspace with a message, and starts nothing when one cannot be read", async () => {
    const h = setup()
    await expect(
      h.call("session_start", {
        target: "bot",
        title: "Sum",
        instruction: "go",
        attachments: [{ path: "a.txt" }, { path: "missing.txt" }],
      }),
    ).rejects.toThrow('"missing.txt": no file')
    expect(h.created).toEqual([])
    expect(h.sessions.list()).toEqual([])
    await h.call("session_start", {
      target: "bot",
      title: "Sum",
      instruction: "go",
      attachments: [{ path: "a.txt" }],
    })
    await h.call("session_send", {
      session_id: "s1",
      message: "and this",
      attachments: [{ path: "b.png" }],
    })
    expect(h.reads.at(-1)).toEqual({ botId: "a", paths: ["b.png"] })
    expect(h.sent.map((message) => message.attachments.map((file) => file.name))).toEqual([
      ["a.txt"],
      ["b.png"],
    ])
    await expect(
      h.call("session_send", { session_id: "s1", message: "x", attachments: [{ file: "c" }] }),
    ).rejects.toThrow("attachments.0")
  })

  it("sends for a peer as the Peer of peers, as the Main decides from its turn", async () => {
    const h = setup()
    await h.sessions.entrust("a", "s2")
    h.routeAs({ via: "peer", peerMessages: ["p_1"] })
    await h.call("session_send", { session_id: "s2", message: "for Nova" })
    expect(h.sent.at(-1)?.route).toEqual({ via: "peer", peerMessages: ["p_1"] })
  })

  it("says a bot without delegates starts sessions on its main model only", async () => {
    const h = setup()
    await expect(
      h.call("session_start", { target: "bot", title: "Sum", instruction: "go", model: "p/m" }),
    ).rejects.toThrow("no delegate models")
    await h.call("session_start", { target: "bot", title: "Sum", instruction: "go" })
    expect(h.created[0]?.model).toEqual({ role: "main" })
  })

  it("operates only sessions the bot's Main manages", async () => {
    const h = setup()
    await expect(h.call("session_send", { session_id: "s2", message: "hi" })).rejects.toThrow(
      "not managed",
    )
    await h.sessions.entrust("a", "s2")
    await h.call("session_send", { session_id: "s2", message: "hi", mode: "steer" })
    expect(h.sent.at(-1)?.mode).toBe("steer")
  })

  it("answers a question as the Main only when the Main is the answerer", async () => {
    const h = setup()
    await h.sessions.entrust("a", "s2")
    h.open.set("s2", [question])
    await expect(
      h.call("session_answer", { session_id: "s2", interaction_id: "q1", approved: true }),
    ).rejects.toThrow("answers: give one answer per question")
    await h.call("session_answer", {
      session_id: "s2",
      interaction_id: "q1",
      answers: [{ id: "a", selected: ["x"] }],
    })
    expect(h.answered).toEqual([
      {
        sessionId: "s2",
        answer: { kind: "question", answers: [{ id: "a", selected: ["x"] }] },
      },
    ])
    await h.sessions.setAnswerer("a", "s2", "owner")
    await expect(
      h.call("session_answer", {
        session_id: "s2",
        interaction_id: "q1",
        answers: [{ id: "a", selected: ["x"] }],
      }),
    ).rejects.toThrow("your owner answers")
  })

  it("reads a session's state, waiting questions and messages", async () => {
    const h = setup()
    await h.sessions.entrust("a", "s2")
    h.open.set("s2", [question])
    const read = await h.call("session_read", { session_id: "s2" })
    expect(read.text).toContain("Session s2: waiting; questions answered by you.")
    expect(read.text).toContain("  - [a] Which? (options: x)")
    expect(read.text).toContain("(no new messages)")
    expect(read.data).toStrictEqual({
      kind: "messages",
      state: "waiting",
      waiting: [question],
      waitingForOwner: [],
      entries: [],
      omitted: 0,
    })
  })

  it("pages through a long message from the offset its cut mark gives", async () => {
    const h = setup()
    await h.sessions.entrust("a", "s2")
    const text = `${"a".repeat(2000)}${"b".repeat(8000)}${"c".repeat(500)}`
    h.transcripts.set("s2", [said("a1", text), toolResult("t1")])
    const overview = await h.call("session_read", { session_id: "s2" })
    expect(overview.text).toContain(
      `--- session [a1]\n${"a".repeat(2000)}… [cut: 8500 more characters; read on with session_read session_id="s2" message_id="a1" offset=2000]`,
    )
    expect(overview.data).toMatchObject({
      kind: "messages",
      entries: [{ id: "a1", page: { offset: 0, end: 2000, total: 10500, next: 2000 } }],
    })
    const second = await h.call("session_read", {
      session_id: "s2",
      message_id: "a1",
      offset: 2000,
    })
    expect(second.text).toBe(
      [
        "Session s2: one message, characters 2000–9999 of 10500.",
        "--- session [a1]",
        `${"b".repeat(8000)}… [cut: 500 more characters; read on with session_read session_id="s2" message_id="a1" offset=10000]`,
      ].join("\n"),
    )
    expect(second.data).toStrictEqual({
      kind: "message",
      sessionId: "s2",
      message: {
        id: "a1",
        speaker: "assistant",
        page: { text: "b".repeat(8000), offset: 2000, end: 10000, total: 10500, next: 10000 },
      },
    })
    const last = await h.call("session_read", { session_id: "s2", message_id: "a1", offset: 10000 })
    expect(last.text).toBe(
      [
        "Session s2: one message, characters 10000–10499 of 10500.",
        "--- session [a1]",
        "c".repeat(500),
      ].join("\n"),
    )
    expect(last.data).toStrictEqual({
      kind: "message",
      sessionId: "s2",
      message: {
        id: "a1",
        speaker: "assistant",
        page: { text: "c".repeat(500), offset: 10000, end: 10500, total: 10500 },
      },
    })
    const start = await h.call("session_read", { session_id: "s2", message_id: "a1", offset: 0 })
    expect(start.text).toMatch(/^Session s2: one message, characters 0–7999 of 10500\.\n/)
  })

  it("reads an empty message from 0 only", async () => {
    const h = setup()
    await h.sessions.entrust("a", "s2")
    h.transcripts.set("s2", [
      {
        id: "r1",
        role: "user",
        source: { kind: "user", principal: { kind: "dsh-bot", botId: "a", via: "main" } },
        content: [{ type: "text", text: "  " }],
      },
    ])
    const empty = await h.call("session_read", { session_id: "s2", message_id: "r1", offset: 0 })
    expect(empty.text).toBe(
      "Session s2: one message, no characters (it is empty).\n--- you (Main) [r1]\n",
    )
    await expect(
      h.call("session_read", { session_id: "s2", message_id: "r1", offset: 1 }),
    ).rejects.toThrow("offset 1 is past the end: the text has 0 characters")
  })

  it("pages through the plan of a waiting plan review", async () => {
    const h = setup()
    await h.sessions.entrust("a", "s2")
    const plan = `${"p".repeat(2000)}${"q".repeat(10)}`
    h.open.set("s2", [{ id: "i3", kind: "plan-review", question: "ok?", plan }])
    const overview = await h.call("session_read", { session_id: "s2" })
    expect(overview.text).toContain(
      `- interaction i3: plan review — ok?\n${"p".repeat(2000)}… [cut: 10 more characters; read on with session_read session_id="s2" interaction_id="i3" offset=2000]`,
    )
    const rest = await h.call("session_read", {
      session_id: "s2",
      interaction_id: "i3",
      offset: 2000,
    })
    expect(rest.text).toBe(
      `Session s2: plan of interaction i3, characters 2000–2009 of 2010.\n${"q".repeat(10)}`,
    )
    expect(rest.data).toStrictEqual({
      kind: "plan",
      sessionId: "s2",
      interactionId: "i3",
      page: { text: "q".repeat(10), offset: 2000, end: 2010, total: 2010 },
    })
  })

  it("refuses a page read whose arguments do not fit together or point at nothing", async () => {
    const h = setup()
    await h.sessions.entrust("a", "s2")
    h.transcripts.set("s2", [said("a1", "short"), toolResult("t1")])
    h.open.set("s2", [question])
    const refusals: readonly (readonly [Record<string, unknown>, string])[] = [
      [{ message_id: "a1" }, "offset: needed with message_id (0 reads from the start)"],
      [{ interaction_id: "q1" }, "offset: needed with interaction_id (0 reads from the start)"],
      [{ offset: 0 }, "offset: goes only with message_id or interaction_id"],
      [{ message_id: "a1", offset: 0, after: "a1" }, "after: does not go with message_id"],
      [{ message_id: "a1", offset: 0, limit: 5 }, "limit: does not go with message_id"],
      [{ interaction_id: "q1", offset: 0, limit: 5 }, "limit: does not go with interaction_id"],
      [
        { message_id: "a1", interaction_id: "q1", offset: 0 },
        "interaction_id: give message_id or interaction_id, not both",
      ],
      [{ message_id: "a1", offset: -1 }, "offset"],
      [{ message_id: "a1", offset: 1.5 }, "offset"],
      [{ message_id: "x", offset: 0 }, 'message_id: "x" is not a message session_read shows'],
      [{ message_id: "t1", offset: 0 }, 'message_id: "t1" is not a message session_read shows'],
      [{ message_id: "a1", offset: 5 }, "offset 5 is past the end: the text has 5 characters"],
      [
        { interaction_id: "q1", offset: 0 },
        'interaction_id: "q1" is not a plan review waiting in this session',
      ],
      [
        { interaction_id: "x", offset: 0 },
        'interaction_id: "x" is not a plan review waiting in this session',
      ],
    ]
    for (const [args, error] of refusals) {
      await expect(h.call("session_read", { session_id: "s2", ...args })).rejects.toThrow(error)
    }
    await expect(
      h.call("session_read", { session_id: "s9", message_id: "a1", offset: 0 }),
    ).rejects.toThrow("not managed")
  })

  it("stops a running turn, marking its end as the Main's own, and releases with an archive", async () => {
    const h = setup()
    await h.call("session_start", { target: "bot", title: "Sum", instruction: "go" })
    await h.call("session_stop", { session_id: "s1" })
    expect(h.stopping).toEqual(["s1"])
    expect(h.stopped).toEqual(["s1"])
    const listed = await h.call("session_list", {})
    expect(listed.text).toContain('- s1 "Sum": started by you; questions answered by you; running')
    expect(listed.text).toContain("omit model for your main model (profile-default)")
    await h.call("session_release", { session_id: "s1", archive: true })
    expect(h.archived).toEqual(["s1"])
    expect(h.ended).toEqual([])
    expect(h.sessions.list()).toEqual([])
  })

  it("returns the data of every tool through DSH's tool pipeline", async () => {
    const h = setup()
    const root = new Context()
    const pipeline = await toolPipeline(root)
    await root.plugin(sessionBot(h.tools))
    await root.plugin(BotSessionTools, { botId: "a", token: "t" })
    await h.sessions.entrust("a", "s2")
    h.transcripts.set("s2", [said("a1", "short"), said("a2", "x".repeat(2010)), toolResult("t1")])
    h.open.set("s2", [
      question,
      { id: "i3", kind: "plan-review", question: "ok?", plan: "p".repeat(2010) },
      {
        id: "ap1",
        kind: "approval",
        subject: "bash",
        question: { en: "Run it?" },
        actions: ["allow-once", "reject"],
        delegated: false,
      },
    ])
    h.waits.set("s2", [{ id: "d1", kind: "approval", summary: "bash: rm" }])
    const calls: readonly (readonly [SessionToolRequest["tool"], object])[] = [
      ["session_list", {}],
      ["session_start", { target: "bot", title: "Sum", instruction: "go" }],
      ["session_read", { session_id: "s1" }],
      ["session_read", { session_id: "s2" }],
      ["session_read", { session_id: "s2", after: "a1", limit: 1 }],
      ["session_read", { session_id: "s2", message_id: "a1", offset: 0 }],
      ["session_read", { session_id: "s2", message_id: "a2", offset: 2000 }],
      ["session_read", { session_id: "s2", interaction_id: "i3", offset: 2000 }],
      ["session_send", { session_id: "s2", message: "hi" }],
      [
        "session_answer",
        { session_id: "s2", interaction_id: "q1", answers: [{ id: "a", selected: ["x"] }] },
      ],
      ["session_stop", { session_id: "s1" }],
      ["session_stop", { session_id: "s2" }],
      ["session_list", {}],
      ["session_release", { session_id: "s1", archive: true }],
    ]
    for (const [tool, args] of calls) {
      const result = await pipeline.call({ id: "m" }, tool, args)
      expect(result.isError ? result.content : undefined, `${tool} ${JSON.stringify(args)}`).toBe(
        undefined,
      )
    }
    expect(new Set(calls.map(([tool]) => tool))).toEqual(new Set(SESSION_TOOL_NAMES))
  })
})

describe("session tools in Workspaces", () => {
  const grant: BotWorkspaceGrant = {
    botId: "a",
    workspaceId: "w1",
    agentPreset: "standard",
    permission: { sandbox: "workspace-write", approval: "ask" },
    model: { kind: "fixed", provider: "p", model: "big" },
    since: 1,
  }
  const setup = () => {
    const w = world()
    const created: { workspaceId: string; title: string; model: BotModelChoice }[] = []
    const sent: OperatorMessage[] = []
    const waits = new Map<string, DshWait[]>()
    let refused: string | undefined
    const tools = createManagedTools({
      route: () => ({ via: "main" }),
      attachments: async () => [],
      refusal: (_botId, _token, agentId) =>
        agentId === "m" ? undefined : "only in the Main session",
      sessions: w.sessions,
      models: () => ({
        main: { kind: "profile-default" },
        delegates: [{ kind: "fixed", provider: "p", model: "light" }],
      }),
      create: async () => "s1",
      async createInWorkspace(granted, options) {
        created.push({ workspaceId: granted.workspaceId, ...options })
        return created.length === 1 ? "ws2" : "ws1"
      },
      workspaces: (botId) =>
        botId === "a"
          ? [{ grant, workspace: { workspaceId: "w1", title: "Site", path: "/tmp/site" } }]
          : [],
      authority: () => refused,
      async prompt(message) {
        sent.push(message)
      },
      messages: async () => [],
      activity: () => "idle",
      interactions: () => [],
      waits: (sessionId) => waits.get(sessionId) ?? [],
      answer: async () => ({ accepted: true }),
      stop: () => {},
      archive: async () => {},
      follow: { stopping: () => {} },
    })
    const call = async (tool: SessionToolRequest["tool"], args: unknown) => {
      const response = await tools.call("a", "t", { agentId: "m", tool, args })
      expectLosslessJson(response.data)
      return response
    }
    return {
      ...w,
      call,
      created,
      sent,
      waits,
      refuse: (reason: string | undefined) => {
        refused = reason
      },
    }
  }

  it("starts a session in a granted Workspace on its model, the owner answering, and sends the instruction as it is", async () => {
    const h = setup()
    await expect(
      h.call("session_start", { target: "workspace:w2", title: "Fix", instruction: "go" }),
    ).rejects.toThrow('Workspace "w2" is not one granted to you')
    await h.call("session_start", { target: "workspace:w1", title: "Fix", instruction: "Fix it." })
    await h.call("session_start", {
      target: "workspace:w1",
      title: "Fix",
      instruction: "go",
      model: "p/light",
    })
    expect(h.created).toEqual([
      { workspaceId: "w1", title: "Fix", model: grant.model },
      { workspaceId: "w1", title: "Fix", model: { kind: "fixed", provider: "p", model: "light" } },
    ])
    expect(h.sessions.get("ws2")).toMatchObject({
      target: { kind: "workspace", workspaceId: "w1" },
      answerer: "owner",
      origin: "main",
    })
    expect(h.sent[0]).toMatchObject({ sessionId: "ws2", route: { via: "main" }, text: "Fix it." })
  })

  it("lists the granted Workspaces with what their sessions run under, and what waits for the owner", async () => {
    const h = setup()
    await h.sessions.entrust("a", "ws1")
    h.waits.set("ws1", [{ id: "d1", kind: "approval", summary: "bash: rm" }])
    const listed = await h.call("session_list", {})
    expect(listed.text).toContain(
      '- workspace:w1 "Site" at /tmp/site: Agent preset standard, sandbox workspace-write, approval ask, model p/big',
    )
    expect(listed.text).toContain(
      "- ws1 (Workspace w1): handed over by your owner; questions answered by your owner; waiting",
    )
    const read = await h.call("session_read", { session_id: "ws1" })
    expect(read.text).toContain("Waiting for your owner in the Web UI:\n- approval: bash: rm")
  })

  it("refuses every Workspace operation in a turn that took in someone else's message, bot sessions still work", async () => {
    const h = setup()
    await h.sessions.entrust("a", "ws1")
    await h.sessions.entrust("a", "s2")
    h.refuse("someone else wrote")
    await expect(
      h.call("session_start", { target: "workspace:w1", title: "Fix", instruction: "go" }),
    ).rejects.toThrow("someone else wrote")
    for (const [tool, args] of [
      ["session_send", { session_id: "ws1", message: "hi" }],
      ["session_read", { session_id: "ws1" }],
      ["session_read", { session_id: "ws1", message_id: "a1", offset: 0 }],
      ["session_read", { session_id: "ws1", interaction_id: "i1", offset: 0 }],
      ["session_stop", { session_id: "ws1" }],
      ["session_release", { session_id: "ws1" }],
    ] as const) {
      await expect(h.call(tool, args)).rejects.toThrow("someone else wrote")
    }
    await h.call("session_send", { session_id: "s2", message: "hi" })
    const listed = await h.call("session_list", {})
    expect(listed.text).toContain("Workspace sessions are not listed: someone else wrote.")
    expect(listed.text).not.toContain("ws1")
    expect(listed.text).toContain("- s2")
  })
})
