import { Context, Service } from "@deepseek-ai/cordis"
import { describe, expect, it } from "vitest"
import { BOT_SERVICE, type BotSessionModelRequest } from "../src/contract"
import type { RelayRecord } from "../src/host/managed/domain"
import { createManagedFollow } from "../src/host/managed/follow"
import { type SessionNoticeEvent, sessionNotice } from "../src/host/managed/notice"
import { createManagedPanel } from "../src/host/managed/panel"
import { createManagedTools, type ManagedTools } from "../src/host/managed/tools"
import {
  renderTranscript,
  SESSION_VOICES,
  transcriptOf,
  transcriptTextOf,
} from "../src/host/managed/transcript"
import type { DshWait } from "../src/host/managed/waits"
import { delegateNamed, isDelegate, modelIdOf } from "../src/host/models/delegates"
import type {
  OperatorAttachment,
  OperatorMessage,
  OperatorRoute,
} from "../src/host/operator/contract"
import type { FetchRequest } from "../src/host/operator/fetch"
import type { TranscriptMessage } from "../src/host/spoken-messages"
import {
  AGENT_BELONGS_TO_BOT,
  ATTACH_AGENT_TOOLS,
  CALL_SESSION_TOOL,
  SESSION_TOOL_NAMES,
  SESSION_TOOLS_AVAILABLE,
  type SessionToolRequest,
  WATCH_TOOL_AVAILABILITY,
} from "../src/internal"
import BotSessionTools from "../src/plugins/sessions"
import type { BotInteraction, BotInteractionAnswer } from "../src/shared/interactions"
import type { BotManagedSession } from "../src/shared/managed-sessions"
import type { BotModelChoice } from "../src/shared/models"
import type { BotWorkspaceGrant } from "../src/shared/workspaces"
import { expectLosslessJson } from "./support/lossless"
import { fakeFastMode, fakeOperator, fakeSources, workspaceGate, world } from "./support/managed"
import { toolPipeline } from "./support/tool-pipeline"
import { TestAgents } from "./support/tools"

const sessionBot = (tools: ManagedTools) =>
  class SessionBot extends Service {
    constructor(ctx: Context) {
      super(ctx, BOT_SERVICE)
    }
    [SESSION_TOOLS_AVAILABLE](botId: string, token: string, agentId: string) {
      return tools.available(botId, token, agentId)
    }
    [CALL_SESSION_TOOL](
      botId: string,
      token: string,
      request: SessionToolRequest,
      signal: AbortSignal,
    ) {
      return tools.call(botId, token, request, signal)
    }
    [WATCH_TOOL_AVAILABILITY](_botId: string, _token: string, _listener: () => void) {
      return () => {}
    }
    [AGENT_BELONGS_TO_BOT]() {
      return true
    }
    [ATTACH_AGENT_TOOLS](_botId: string, _token: string, _registry: unknown) {
      return () => {}
    }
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
      { kind: "turn", turn: { phase: "completed" }, presented: 2 },
      "turn completed; presented 2 files; fetch them with session_fetch. Read it with session_read.",
    ],
    [
      { kind: "turn", turn: { phase: "failed", message: "boom" }, presented: 1 },
      "turn failed: boom; presented 1 file; fetch it with session_fetch. Read it with session_read.",
    ],
    [
      { kind: "turn", turn: { phase: "cancelled", by: "user" }, presented: 1 },
      "turn cancelled; presented 1 file; fetch it with session_fetch.",
    ],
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
      turn: () => ({
        turn: 1,
        open: false,
        carried: false,
        inputs: ["owner"],
        peerMessages: [],
        outsiders: [],
      }),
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

  it("adds to a turn's end how many files the session presented in that turn", () => {
    const { told, end, follow } = setup()
    const presented = (sessionId: string, turn: number, count: number) =>
      follow.sessionEvent(sessionId, {
        type: "deliverables/presented",
        data: {
          turn,
          callId: "c",
          files: Array.from({ length: count }, (_, i) => ({ path: `/f${i}` })),
        },
      })
    presented("s1", 0, 5)
    presented("s1", 1, 2)
    presented("s1", 1, 1)
    presented("s2", 1, 1)
    end("s1", { kind: "completed" })
    end("s1", { kind: "completed" })
    expect(told).toEqual([
      's1 {"kind":"turn","turn":{"phase":"completed"},"presented":3}',
      's1 {"kind":"turn","turn":{"phase":"completed"}}',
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
      { type: "tool-call", id: "c1", name: "bash", arguments: '{"command":"echo $((1+2))"}' },
    ]),
    { ...message("t1", "tool", { kind: "tool" }, [{ type: "text", text: "3" }]), toolCallId: "c1" },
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
      { limit: 10, tools: 10 },
      SESSION_VOICES,
    ).entries
    expect(said.map((entry) => [entry.speaker, entry.page.text])).toEqual([
      ["owner", "hello"],
      ["main", "Add 1 and 2."],
      ["main", "For Nova."],
      ["main", "Old."],
    ])
  })

  it("keeps what people and the model wrote, the newest ones, and ends at the last message", () => {
    expect(transcriptOf(messages, { limit: 4, tools: 10 }, SESSION_VOICES)).toStrictEqual({
      entries: [
        { id: "r1", speaker: "main", page: whole("Add 1 and 2.") },
        { id: "a1", speaker: "assistant", page: whole("Adding.") },
        {
          id: "t1",
          speaker: "tool",
          tool: { name: "bash", input: 'command="echo $((1+2))"' },
          page: whole("3"),
        },
        { id: "n1", speaker: "notice", page: whole("a notice") },
        { id: "a2", speaker: "assistant", page: whole("3") },
      ],
      toolsLeftOut: [],
      omitted: 1,
      cursor: "a2",
    })
    expect(
      transcriptOf(messages, { after: "u1", limit: 1, tools: 10 }, SESSION_VOICES).entries,
    ).toStrictEqual([{ id: "a2", speaker: "assistant", page: whole("3") }])
    expect(
      transcriptOf(messages, { after: "a2", limit: 5, tools: 10 }, SESSION_VOICES),
    ).toStrictEqual({
      entries: [],
      toolsLeftOut: [],
      omitted: 0,
      cursor: "a2",
    })
    expect(transcriptOf([], { limit: 5, tools: 10 }, SESSION_VOICES)).toStrictEqual({
      entries: [],
      toolsLeftOut: [],
      omitted: 0,
    })
    expect(
      transcriptOf(messages.slice(0, 3), { limit: 5, tools: 10 }, SESSION_VOICES).entries.map(
        (e) => e.speaker,
      ),
    ).toStrictEqual(["owner", "main"])
  })

  it("refuses a cursor that is not a message of the session", () => {
    expect(() =>
      transcriptOf(messages, { after: "x", limit: 5, tools: 10 }, SESSION_VOICES),
    ).toThrow("not a message")
  })

  it("counts what the limit left out in the singular and the plural", () => {
    const entries = [{ id: "a2", speaker: "assistant", page: whole("3") }] as const
    expect(
      renderTranscript(
        { sessionId: "s2" },
        { entries, toolsLeftOut: [], omitted: 1, cursor: "a2" },
      ),
    ).toBe("(1 earlier message left out)\n--- session [a2]\n3")
    expect(
      renderTranscript(
        { sessionId: "s2" },
        { entries, toolsLeftOut: [], omitted: 2, cursor: "a2" },
      ),
    ).toMatch(/^\(2 earlier messages left out\)/)
  })

  it("shows the final reply of a turn up to 8,000 characters and says how to read on", () => {
    const long = message("a3", "assistant", { kind: "model" }, [
      { type: "text", text: "😀".repeat(10500) },
    ])
    const transcript = transcriptOf([long], { limit: 5, tools: 10 }, SESSION_VOICES)
    expect(transcript.entries).toStrictEqual([
      {
        id: "a3",
        speaker: "assistant",
        page: { text: "😀".repeat(8000), offset: 0, end: 8000, total: 10500, next: 8000 },
      },
    ])
    expect(renderTranscript({ sessionId: "s2" }, transcript)).toBe(
      `--- session [a3]\n${"😀".repeat(8000)}… [cut: 2500 more characters; read on with session_read session_id="s2" message_id="a3" offset=8000]`,
    )
  })

  it("cuts an assistant message that calls a tool at 2,000 characters", () => {
    const step = message("a3", "assistant", { kind: "model" }, [
      { type: "text", text: "😀".repeat(2500) },
      { type: "tool-call", id: "c1", name: "bash", arguments: "{}" },
    ])
    const transcript = transcriptOf([step], { limit: 5, tools: 10 }, SESSION_VOICES)
    expect(transcript.entries).toStrictEqual([
      {
        id: "a3",
        speaker: "assistant",
        page: { text: "😀".repeat(2000), offset: 0, end: 2000, total: 2500, next: 2000 },
      },
    ])
    expect(renderTranscript({ sessionId: "s2" }, transcript)).toBe(
      `--- session [a3]\n${"😀".repeat(2000)}… [cut: 500 more characters; read on with session_read session_id="s2" message_id="a3" offset=2000]`,
    )
  })

  it("cuts a tool result at 2,000 characters even when it ends the transcript", () => {
    const result = {
      ...message("t1", "tool", { kind: "tool" }, [{ type: "text", text: "😀".repeat(2500) }]),
      toolCallId: "c1",
    }
    const transcript = transcriptOf([result], { limit: 5, tools: 10 }, SESSION_VOICES)
    expect(transcript.entries).toStrictEqual([
      {
        id: "t1",
        speaker: "tool",
        page: { text: "😀".repeat(2000), offset: 0, end: 2000, total: 2500, next: 2000 },
      },
    ])
    expect(renderTranscript({ sessionId: "s2" }, transcript)).toBe(
      `--- tool [t1]\n${"😀".repeat(2000)}… [cut: 500 more characters; read on with session_read session_id="s2" message_id="t1" offset=2000]`,
    )
  })

  it("finds one message by its id, as the transcript shows it", () => {
    expect(transcriptTextOf(messages, "r1", SESSION_VOICES)).toEqual({
      id: "r1",
      speaker: "main",
      text: "Add 1 and 2.",
    })
    expect(transcriptTextOf(messages, "t1", SESSION_VOICES)).toEqual({
      id: "t1",
      speaker: "tool",
      tool: { name: "bash", input: 'command="echo $((1+2))"' },
      text: "3",
    })
    expect(transcriptTextOf(messages, "x", SESSION_VOICES)).toBeUndefined()
  })

  it("puts each tool call's result after it, with its name, a short input and whether it failed", () => {
    const transcript = transcriptOf(
      [
        message("a1", "assistant", { kind: "model" }, [
          {
            type: "tool-call",
            id: "c1",
            name: "write",
            arguments: JSON.stringify({ path: "a.txt", content: "x".repeat(300), mode: 7 }),
          },
          { type: "tool-call", id: "c2", name: "bash", arguments: "not json" },
          { type: "tool-call", id: "c3", name: "read", arguments: "{}" },
        ]),
        {
          ...message("t1", "tool", { kind: "tool" }, [{ type: "text", text: "😀".repeat(2100) }]),
          toolCallId: "c1",
        },
        {
          ...message("t2", "tool", { kind: "tool" }, [{ type: "text", text: "no such file" }]),
          toolCallId: "c2",
          isError: true,
        },
        message("t3", "tool", { kind: "tool" }, [{ type: "text", text: "lost" }]),
      ],
      { limit: 10, tools: 10 },
      SESSION_VOICES,
    )
    expect(transcript.entries.map((entry) => [entry.id, entry.tool, entry.failed])).toEqual([
      [
        "t1",
        { name: "write", input: `path="a.txt", content="${"x".repeat(58)}…, mode=7` },
        undefined,
      ],
      ["t2", { name: "bash", input: "not json" }, true],
      ["t3", undefined, undefined],
    ])
    expect(renderTranscript({ sessionId: "s2" }, transcript)).toBe(
      [
        `--- tool write [t1]: path="a.txt", content="${"x".repeat(58)}…, mode=7`,
        `${"😀".repeat(2000)}… [cut: 100 more characters; read on with session_read session_id="s2" message_id="t1" offset=2000]`,
        "--- tool bash [t2] (failed): not json",
        "no such file",
        "--- tool [t3]",
        "lost",
      ].join("\n"),
    )
  })

  it("lists each message's images and files with their attachment ids", () => {
    const transcript = transcriptOf(
      [
        message("u1", "user", { kind: "user" }, [
          { type: "text", text: "see" },
          {
            type: "image",
            attachment: {
              attachmentId: "img1",
              mediaType: "image/png",
              bytes: 2048,
              name: "shot.png",
            },
          },
          {
            type: "image",
            attachment: { attachmentId: "img2", mediaType: "image/png", bytes: 10 },
          },
          { type: "file", attachment: { attachmentId: "f1", name: "r.pdf", bytes: 30 } },
        ]),
      ],
      { limit: 10, tools: 10 },
      SESSION_VOICES,
    )
    expect(transcript.entries[0]?.attachments).toEqual([
      { kind: "image", id: "img1", name: "shot.png", bytes: 2048 },
      { kind: "image", id: "img2", bytes: 10 },
      { kind: "file", id: "f1", name: "r.pdf", bytes: 30 },
    ])
    expect(renderTranscript({ sessionId: "s2" }, transcript)).toBe(
      [
        "--- owner [u1]",
        "see",
        "[image shot.png, 2.0 KiB, attachment img1]",
        "[image, 10 B, attachment img2]",
        "[file r.pdf, 30 B, attachment f1]",
      ].join("\n"),
    )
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
    const gate = workspaceGate()
    const waits = new Map<string, DshWait[]>()
    const op = fakeOperator()
    const reads: { botId: string; paths: readonly string[] }[] = []
    let route: OperatorRoute = { via: "main" }
    const answered: { sessionId: string; answer: BotInteractionAnswer }[] = []
    const stopped: string[] = []
    const stopping: string[] = []
    const open = new Map<string, BotInteraction[]>()
    const transcripts = new Map<string, TranscriptMessage[]>()
    const fake = fakeSources(transcripts)
    fake.clock.now = 20_000
    for (const id of ["s1", "c1"]) fake.clock.running.add(id)
    for (const id of ["s1", "s2"]) fake.projections.set(id, {})
    const fetched: FetchRequest[] = []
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
      workspace: gate.gate,
      hostTrafficRefusal: () => undefined,
      waits: (sessionId) => waits.get(sessionId) ?? [],
      operator: op.operator,
      forks: { during: (_botId, fork) => fork() },
      commands: ["compact"],
      sources: fake.sources,
      fastMode: fakeFastMode(),
      async fetch(request) {
        fetched.push(request)
        return {
          path: "/w/.inbox/sessions/s2/report.pdf",
          name: "report.pdf",
          bytes: 3,
          sha256: "a".repeat(64),
        }
      },
      now: () => 20_000,
      activity: (sessionId) => (sessionId === "s1" || sessionId === "c1" ? "running" : "idle"),
      interactions: (sessionId) => open.get(sessionId) ?? [],
      async answer(sessionId, _id, answer) {
        answered.push({ sessionId, answer })
        return { accepted: true }
      },
      stop: (sessionId) => stopped.push(sessionId),
      follow: {
        stopping: (sessionId) => stopping.push(sessionId),
        ownGoalChange: (_sessionId, change) => change(),
      },
    })
    const call = async (tool: SessionToolRequest["tool"], args: unknown, agentId = "m") => {
      const response = await tools.call(
        "a",
        "t",
        { agentId, tool, args },
        new AbortController().signal,
      )
      expectLosslessJson(response.data)
      return response
    }
    return {
      ...w,
      tools,
      call,
      created,
      inWorkspace,
      sent: op.sent,
      reads,
      routeAs: (next: OperatorRoute) => {
        route = next
      },
      answered,
      stopped,
      stopping,
      open,
      transcripts,
      waits,
      gate,
      ...fake,
      subagentMessages: op.subagentMessages,
      interrupted: op.interrupted,
      options: op.options,
      fetched,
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
      sessionId: "s2",
      state: "waiting",
      head: { figures: {}, presented: [] },
      toolsLeftOut: [],
      waiting: [question],
      waitingForOwner: [],
      entries: [],
      omitted: 0,
    })
  })

  it("leaves out what a session has not shown yet instead of giving it no value", async () => {
    const h = setup()
    await h.sessions.entrust("a", "s1")
    h.projections.set("s1", {
      sessionStats: {
        turns: 0,
        steps: 0,
        llmMs: 0,
        toolMs: 0,
        ttftMs: 0,
        ttftSteps: 0,
        decodeMs: 0,
        decodeTokens: 0,
      },
      modelSelection: { lastUsed: null, next: null },
      goal: null,
      inbox: {
        "next-turn": [{ id: "q3", content: [], source: { kind: "user" } }],
        "next-step": [],
      },
    })
    h.pressures.set("s1", { pressureTokens: 10, contextWindow: 0 })
    const read = await h.call("session_read", { session_id: "s1" })
    expect(read.data).toStrictEqual({
      kind: "messages",
      sessionId: "s1",
      state: "running",
      waiting: [],
      waitingForOwner: [],
      head: {
        queue: [{ id: "q3", mode: "queue", sender: "owner" }],
        figures: { context: { tokens: 10 }, turns: 0, steps: 0, modelMs: 0, toolMs: 0 },
        presented: [],
      },
      entries: [],
      toolsLeftOut: [],
      omitted: 0,
    })
    const listed = await h.call("session_list", {})
    expect(listed.data).toMatchObject({ sessions: [{ sessionId: "s1", state: "running" }] })
    expect((listed.data as { sessions: object[] }).sessions[0]).not.toHaveProperty("contextPercent")
    h.options.command = { kind: "success" }
    const ran = await h.call("session_command", { session_id: "s1", line: "/compact" })
    expect(ran.data).toStrictEqual({ command: "compact", result: { kind: "success" } })
    h.options.goal = {
      kind: "changed",
      goal: { id: "g1", revision: 2, objective: "Ship", phase: "paused", rounds: 0, maxRounds: 5 },
    }
    const paused = await h.call("session_goal", {
      session_id: "s1",
      action: "pause",
      goal_id: "g1",
      revision: 1,
    })
    expect(paused.data).toStrictEqual({
      goal: {
        kind: "changed",
        goal: {
          id: "g1",
          revision: 2,
          objective: "Ship",
          phase: "paused",
          rounds: 0,
          maxRounds: 5,
        },
      },
    })
  })

  it("pages through a long final reply from the offset its cut mark gives", async () => {
    const h = setup()
    await h.sessions.entrust("a", "s2")
    const text = `${"a".repeat(8000)}${"b".repeat(2000)}${"c".repeat(500)}`
    h.transcripts.set("s2", [said("a1", text), toolResult("t1")])
    const overview = await h.call("session_read", { session_id: "s2" })
    expect(overview.text).toContain(
      `--- session [a1]\n${"a".repeat(8000)}… [cut: 2500 more characters; read on with session_read session_id="s2" message_id="a1" offset=8000]`,
    )
    expect(overview.data).toMatchObject({
      kind: "messages",
      entries: [
        { id: "a1", page: { offset: 0, end: 8000, total: 10500, next: 8000 } },
        { id: "t1", speaker: "tool", page: { text: "3" } },
      ],
    })
    const second = await h.call("session_read", {
      session_id: "s2",
      message_id: "a1",
      offset: 8000,
    })
    expect(second.text).toBe(
      [
        "Session s2: one message, characters 8000–10499 of 10500.",
        "--- session [a1]",
        `${"b".repeat(2000)}${"c".repeat(500)}`,
      ].join("\n"),
    )
    expect(second.data).toStrictEqual({
      kind: "message",
      sessionId: "s2",
      message: {
        id: "a1",
        speaker: "assistant",
        page: {
          text: `${"b".repeat(2000)}${"c".repeat(500)}`,
          offset: 8000,
          end: 10500,
          total: 10500,
        },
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

  const tree = (h: ReturnType<typeof setup>) => {
    h.projections.set("s2", {
      sessionStats: {
        turns: 2,
        steps: 6,
        llmMs: 4000,
        toolMs: 2000,
        ttftMs: 1000,
        ttftSteps: 2,
        decodeMs: 1000,
        decodeTokens: 50,
      },
      modelSelection: { lastUsed: { provider: "p", model: "m" }, next: null },
      goal: {
        goal: {
          id: "g1",
          revision: 2,
          objective: "Ship it",
          phase: "active",
          maxGoalRounds: 5,
        },
        roundsStarted: 1,
      },
      inbox: {
        "next-turn": [
          { id: "q1", content: [{ type: "text", text: "Also lint" }], source: { kind: "user" } },
        ],
        "next-step": [],
      },
      subagentCatalog: [
        { id: "c1", createdAt: 1, mode: "continuable", label: "Look", name: "look" },
        { id: "c2", createdAt: 2, mode: "one-shot", label: "Once" },
      ],
    })
    h.projections.set("c1", {
      subagentCatalog: [],
      subagentTiming: { settledMs: 1000, active: { since: 1000, through: 3000 } },
    })
    h.projections.set("c2", { subagentCatalog: [], subagentTiming: { settledMs: 500 } })
    h.pressures.set("s2", { pressureTokens: 2500, contextWindow: 10_000 })
    h.logs.set("s2", [
      { type: "turn/start", seq: 1, time: 1000, data: { turn: 3 } },
      { type: "step/start", seq: 2, time: 2000, data: { turn: 3, step: 2 } },
      {
        type: "tool/call",
        seq: 3,
        time: 5000,
        data: { turn: 3, step: 2, callId: "k1", name: "bash", arguments: "{}" },
      },
      {
        type: "deliverables/presented",
        seq: 4,
        time: 6000,
        data: { turn: 3, callId: "k0", files: [{ path: "/w/out/report.pdf" }] },
      },
      {
        type: "user/message",
        seq: 5,
        time: 7000,
        data: {
          id: "u1",
          content: [{ type: "file", attachment: { attachmentId: "f1", name: "r.pdf", bytes: 3 } }],
        },
      },
    ])
    h.transcripts.set("c1", [said("x1", "child says"), said("x2", "y".repeat(8100))])
  }

  it("reads what a session does now, its queue, figures, goal, subagents and presented files", async () => {
    const h = setup()
    await h.sessions.entrust("a", "s2")
    tree(h)
    const read = await h.call("session_read", { session_id: "s2" })
    expect(read.text).toContain(
      [
        "Session s2: idle; questions answered by you.",
        "Now: turn 3, step 2; tools without a result yet: bash (15 s).",
        "Queue:",
        "- q1 queue, from your owner: Also lint",
        "Figures: model p/m; context 2500 of 10000 tokens (25%); 50.0 tok/s; first token after 0.5 s on average; 2 turns, 6 steps; model time 4.0 s, tool time 2.0 s.",
        'Goal g1 (revision 2): active, round 1 of 5: "Ship it"',
        "Subagents (read one with subagent=<path or session id>):",
        '- look "Look" (continuable, c1): running, 20 s',
        '- c2 "Once" (one-shot): idle, 0.5 s',
        "Presented files (fetch one with session_fetch):",
        "- presented-4-1 report.pdf at /w/out/report.pdf",
      ].join("\n"),
    )
    expect(read.data).toMatchObject({
      kind: "messages",
      head: { goal: { id: "g1", revision: 2 }, figures: { context: { percent: 25 } } },
    })
    expect(h.found).toEqual(["s2: c1,c2"])
    const listed = await h.call("session_list", {})
    expect(listed.text).toContain(
      "- s2: handed over by your owner; questions answered by you; idle; context 25%",
    )
    await h.sessions.entrust("a", "s1")
    h.unreadable.add("s1")
    const broken = await h.call("session_list", {})
    expect(broken.text).toContain(
      '- s1: handed over by your owner; questions answered by you; running; context could not be read: no session "s1"',
    )
    expect(broken.data).toMatchObject({
      sessions: [
        { sessionId: "s2", contextPercent: 25 },
        { sessionId: "s1", contextUnreadable: 'no session "s1"' },
      ],
    })
  })

  it("reads, sends to and stops a subagent of a managed session, and nothing outside it", async () => {
    const h = setup()
    await h.sessions.entrust("a", "s2")
    tree(h)
    const read = await h.call("session_read", { session_id: "s2", subagent: "look" })
    expect(read.text).toMatch(
      /^Subagent look \(continuable, session c1\) of session s2: running\.\n--- session \[x1\]\nchild says\n--- session \[x2\]\n/,
    )
    expect(read.text).toContain(
      'read on with session_read session_id="s2" subagent="look" message_id="x2" offset=8000]',
    )
    const page = await h.call("session_read", {
      session_id: "s2",
      subagent: "c1",
      message_id: "x2",
      offset: 8000,
    })
    expect(page.text).toBe(
      "Subagent look of session s2: one message, characters 8000–8099 of 8100.\n--- session [x2]\n" +
        "y".repeat(100),
    )
    await expect(
      h.call("session_read", { session_id: "s2", subagent: "elsewhere" }),
    ).rejects.toThrow('subagent: "elsewhere" is not a subagent of this session')
    await expect(
      h.call("session_read", {
        session_id: "s2",
        subagent: "look",
        interaction_id: "i",
        offset: 0,
      }),
    ).rejects.toThrow("subagent: does not go with interaction_id")
    await h.call("session_send", {
      session_id: "s2",
      subagent: "look",
      message: "More",
      mode: "steer",
    })
    expect(h.subagentMessages).toEqual([
      {
        botId: "a",
        sessionId: "c1",
        route: { via: "main" },
        text: "More",
        images: [],
        mode: "steer",
      },
    ])
    await expect(
      h.call("session_send", { session_id: "s2", subagent: "c2", message: "More" }),
    ).rejects.toThrow(
      'subagent: "c2" is a one-shot subagent; only a continuable one takes messages',
    )
    await expect(
      h.call("session_send", {
        session_id: "s2",
        subagent: "look",
        message: "More",
        attachments: [{ path: "a.txt" }],
      }),
    ).rejects.toThrow('attachments: a subagent takes only images, and "a.txt" is not one')
    await h.call("session_stop", { session_id: "s2", subagent: "look" })
    expect(h.interrupted).toEqual([{ botId: "a", sessionId: "c1", route: { via: "main" } }])
    expect(await h.call("session_stop", { session_id: "s2", subagent: "c2" })).toMatchObject({
      data: { stopped: false },
    })
  })

  it("reads a subagent's task from its parent as the parent session's, and what it inherited or the owner sent as before", async () => {
    const h = setup()
    await h.sessions.entrust("a", "s2")
    tree(h)
    const user = (id: string, text: string): TranscriptMessage => ({
      id,
      role: "user",
      source: { kind: "user" },
      content: [{ type: "text", text }],
    })
    h.transcripts.set("c1", [
      user("i1", "inherited task"),
      user("d1", "Look into the build."),
      user("w1", "Also the tests."),
    ])
    const logged = (seq: number, id: string, source: object) => ({
      type: "user/message",
      seq,
      time: seq,
      data: { id, role: "user", content: [], source },
    })
    h.logs.set("c1", [
      logged(0, "i1", { kind: "user" }),
      { type: "subagent/descriptor", seq: 1, time: 1, data: {} },
      logged(2, "d1", { kind: "user" }),
      logged(3, "w1", { kind: "user", rpcId: "r1" }),
    ])
    h.inherited.set("c1", 1)
    const read = await h.call("session_read", { session_id: "s2", subagent: "look" })
    expect(read.text).toContain(
      "--- owner [i1]\ninherited task\n--- parent session [d1]\nLook into the build.\n--- owner [w1]\nAlso the tests.",
    )
    const one = await h.call("session_read", {
      session_id: "s2",
      subagent: "look",
      message_id: "d1",
      offset: 0,
    })
    expect(one.text).toContain("--- parent session [d1]")
    const root = await h.call("session_read", { session_id: "s2" })
    expect(root.text).not.toContain("parent session")
  })

  it("fetches an attachment or a presented file of a managed session by the id session_read shows", async () => {
    const h = setup()
    await h.sessions.entrust("a", "s2")
    tree(h)
    const saved = await h.call("session_fetch", {
      session_id: "s2",
      attachment_id: "presented-4-1",
    })
    expect(saved.text).toBe(
      'Saved "report.pdf" (3 B, sha256 aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa) at /w/.inbox/sessions/s2/report.pdf.',
    )
    expect(saved.data).toEqual({
      fetched: {
        path: "/w/.inbox/sessions/s2/report.pdf",
        name: "report.pdf",
        bytes: 3,
        sha256: "a".repeat(64),
      },
    })
    await h.call("session_fetch", { session_id: "s2", attachment_id: "f1" })
    expect(h.fetched).toEqual([
      {
        botId: "a",
        sessionId: "s2",
        place: { kind: "bot", botId: "a" },
        source: {
          kind: "presented",
          file: { id: "presented-4-1", path: "/w/out/report.pdf", name: "report.pdf", turn: 3 },
        },
      },
      {
        botId: "a",
        sessionId: "s2",
        place: { kind: "bot", botId: "a" },
        source: {
          kind: "file",
          ref: { attachmentId: "f1", name: "r.pdf", bytes: 3 },
          name: "r.pdf",
          bytes: 3,
        },
      },
    ])
    await expect(
      h.call("session_fetch", { session_id: "s2", attachment_id: "/etc/passwd" }),
    ).rejects.toThrow('attachment_id: "/etc/passwd" is not an attachment or a presented file')
    await expect(
      h.call("session_fetch", { session_id: "s9", attachment_id: "f1" }),
    ).rejects.toThrow("not managed")
  })

  it("stops a running turn, marking its end as the Main's own, and releases it", async () => {
    const h = setup()
    await h.call("session_start", { target: "bot", title: "Sum", instruction: "go" })
    await h.call("session_stop", { session_id: "s1" })
    expect(h.stopping).toEqual(["s1"])
    expect(h.stopped).toEqual(["s1"])
    const listed = await h.call("session_list", {})
    expect(listed.text).toContain('- s1 "Sum": started by you; questions answered by you; running')
    expect(listed.text).toContain("omit model for your main model (profile-default)")
    await expect(h.call("session_release", { session_id: "s1", archive: true })).rejects.toThrow(
      "Unrecognized key",
    )
    await h.call("session_release", { session_id: "s1" })
    expect(h.ended).toEqual([])
    expect(h.sessions.list()).toEqual([])
  })

  it("returns the data of every tool through DSH's tool pipeline", async () => {
    const h = setup()
    const root = new Context()
    const pipeline = await toolPipeline(root)
    await root.plugin(sessionBot(h.tools))
    await root.plugin(TestAgents)
    await root.plugin(BotSessionTools, { botId: "a", token: "t" })
    await h.sessions.entrust("a", "s2")
    await h.sessions.entrust("a", "ws1")
    tree(h)
    h.projections.set("s2", {
      ...(h.projections.get("s2") as object),
      inbox: {
        "next-turn": [
          {
            id: "q2",
            content: [{ type: "text", text: "Mine" }],
            source: { kind: "user", principal: { kind: "dsh-bot", botId: "a", via: "main" } },
          },
          { id: "q3", content: [], source: { kind: "user" } },
        ],
        "next-step": [],
      },
    })
    h.projections.set("s1", {
      sessionStats: {
        turns: 0,
        steps: 0,
        llmMs: 0,
        toolMs: 0,
        ttftMs: 0,
        ttftSteps: 0,
        decodeMs: 0,
        decodeTokens: 0,
      },
      modelSelection: { lastUsed: null, next: null },
      goal: null,
    })
    h.pressures.set("s1", { pressureTokens: 10, contextWindow: 0 })
    h.transcripts.set("s2", [
      said("a1", "short"),
      said("a2", "x".repeat(2010)),
      toolResult("t1"),
      { ...toolResult("t2"), isError: true },
    ])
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
    const calls: readonly (
      | readonly [SessionToolRequest["tool"], object, () => void]
      | readonly [SessionToolRequest["tool"], object]
    )[] = [
      ["session_list", {}],
      ["session_fast_mode", { session_id: "s2", enabled: false }],
      ["session_start", { target: "bot", title: "Sum", instruction: "go" }],
      ["session_read", { session_id: "s1" }],
      ["session_read", { session_id: "s2" }],
      ["session_read", { session_id: "s2", tools: 0 }],
      ["session_read", { session_id: "s2", after: "a1", limit: 1 }],
      ["session_read", { session_id: "s2", after: "t2" }],
      ["session_read", { session_id: "s2", message_id: "a1", offset: 0 }],
      ["session_read", { session_id: "s2", message_id: "a2", offset: 0 }],
      ["session_read", { session_id: "s2", message_id: "a2", offset: 2000 }],
      ["session_read", { session_id: "s2", message_id: "t2", offset: 0 }],
      ["session_read", { session_id: "s2", interaction_id: "i3", offset: 0 }],
      ["session_read", { session_id: "s2", interaction_id: "i3", offset: 2000 }],
      ["session_read", { session_id: "s2", subagent: "look" }],
      ["session_read", { session_id: "s2", subagent: "c2" }],
      ["session_read", { session_id: "s2", subagent: "look", message_id: "x2", offset: 2000 }],
      ["session_send", { session_id: "s2", message: "hi" }],
      ["session_send", { session_id: "s2", subagent: "look", message: "More" }],
      [
        "session_answer",
        { session_id: "s2", interaction_id: "q1", answers: [{ id: "a", selected: ["x"] }] },
      ],
      ["session_stop", { session_id: "s1" }],
      ["session_stop", { session_id: "s2" }],
      ["session_stop", { session_id: "s2", subagent: "look" }],
      ["session_stop", { session_id: "s2", subagent: "c2" }],
      ["session_fetch", { session_id: "s2", attachment_id: "f1" }],
      ["session_fetch", { session_id: "s2", attachment_id: "presented-4-1" }],
      ["session_queue", { session_id: "s2", item_id: "q2", action: "edit", message: "Better" }],
      ["session_queue", { session_id: "s2", item_id: "q2", action: "remove" }],
      ["session_continue", { session_id: "s2" }],
      ["session_rename", { session_id: "s2", title: "Next" }],
      [
        "session_goal",
        { session_id: "ws1", action: "create", objective: "Ship" },
        () => {
          h.options.goal = { kind: "created", ref: { id: "g1", revision: 1 } }
        },
      ],
      [
        "session_goal",
        { session_id: "ws1", action: "pause", goal_id: "g1", revision: 1 },
        () => {
          h.options.goal = {
            kind: "changed",
            goal: {
              id: "g1",
              revision: 2,
              objective: "Ship",
              phase: "paused",
              rounds: 0,
              maxRounds: 5,
            },
          }
        },
      ],
      [
        "session_goal",
        { session_id: "ws1", action: "clear", goal_id: "g1", revision: 2 },
        () => {
          h.options.goal = { kind: "cleared", ref: { id: "g1", revision: 3 } }
        },
      ],
      [
        "session_command",
        { session_id: "s2", line: "/compact" },
        () => {
          h.options.command = { kind: "success" }
        },
      ],
      [
        "session_command",
        { session_id: "s2", line: "/compact" },
        () => {
          h.options.command = { kind: "error", text: "Nothing to compact." }
        },
      ],
      [
        "session_fork",
        { session_id: "s2", title: "B" },
        () => {
          h.options.forked = "s3"
        },
      ],
      ["session_archive", { session_id: "s2" }],
      ["session_list", {}],
      ["session_unarchive", { session_id: "s2" }],
      ["session_release", { session_id: "s1" }],
    ]
    const agent = { id: "m" }
    await root.serial("agent/status" as never, { agent, status: "running" } as never)
    for (const [tool, args, prepare] of calls) {
      prepare?.()
      const result = await pipeline.call(agent, tool, args)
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
    const gate = workspaceGate()
    const fake = fakeSources(new Map())
    for (const id of ["ws1", "ws2", "ws3"]) fake.projections.set(id, {})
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
      workspace: gate.gate,
      hostTrafficRefusal: () => undefined,
      operator: { ...fakeOperator().operator, prompt: async (message) => void sent.push(message) },
      forks: { during: (_botId, fork) => fork() },
      commands: ["compact"],
      sources: fake.sources,
      fastMode: fakeFastMode(),
      fetch: async () => ({ path: "/x", name: "x", bytes: 0, sha256: "0".repeat(64) }),
      now: () => 0,
      activity: () => "idle",
      interactions: () => [],
      waits: (sessionId) => waits.get(sessionId) ?? [],
      answer: async () => ({ accepted: true }),
      stop: () => {},
      follow: { stopping: () => {}, ownGoalChange: (_sessionId, change) => change() },
    })
    const call = async (
      tool: SessionToolRequest["tool"],
      args: unknown,
      signal = new AbortController().signal,
    ) => {
      const response = await tools.call("a", "t", { agentId: "m", tool, args }, signal)
      expectLosslessJson(response.data)
      return response
    }
    return { ...w, call, created, sent, waits, gate }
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

  it("asks the owner for every Workspace operation in a turn that took in someone else's message, bot sessions still work", async () => {
    const h = setup()
    await h.sessions.entrust("a", "ws1")
    await h.sessions.entrust("a", "s2")
    h.gate.outsiders()
    const start = h.call("session_start", {
      target: "workspace:w1",
      title: "Fix",
      instruction: "go",
    })
    await h.gate.answer("reject")
    await expect(start).rejects.toThrow("your owner declined")
    for (const [tool, args] of [
      ["session_send", { session_id: "ws1", message: "hi" }],
      ["session_read", { session_id: "ws1" }],
      ["session_read", { session_id: "ws1", message_id: "a1", offset: 0 }],
      ["session_read", { session_id: "ws1", interaction_id: "i1", offset: 0 }],
      ["session_stop", { session_id: "ws1" }],
      ["session_fetch", { session_id: "ws1", attachment_id: "x" }],
      ["session_release", { session_id: "ws1" }],
    ] as const) {
      const pending = h.call(tool, args)
      await h.gate.answer("reject")
      await expect(pending).rejects.toThrow("Do not do it another way")
    }
    expect(h.gate.opened).toHaveLength(8)
    expect(h.sent).toEqual([])
    await expect(
      h.call("session_answer", { session_id: "ws1", interaction_id: "i1", approved: true }),
    ).rejects.toThrow("your owner answers")
    await expect(
      h.call("session_start", { target: "workspace:w2", title: "Fix", instruction: "go" }),
    ).rejects.toThrow("not one granted to you")
    await expect(
      h.call("session_start", {
        target: "workspace:w1",
        title: "Fix",
        instruction: "go",
        model: "x",
      }),
    ).rejects.toThrow("delegate")
    await h.call("session_send", { session_id: "s2", message: "hi" })
    expect(h.gate.opened).toHaveLength(8)
    const listed = await h.call("session_list", {})
    expect(listed.text).toContain(
      "Workspace sessions are not listed: this turn took in a message from someone other than your owner, so each use of a Workspace session in it waits for your owner's approval.",
    )
    expect(listed.text).not.toContain("ws1")
    expect(listed.text).toContain("- s2")
  })

  it("goes on once the owner allows it, for the call or for the rest of the turn", async () => {
    const h = setup()
    await h.sessions.entrust("a", "ws1")
    h.gate.outsiders()
    const once = h.call("session_send", { session_id: "ws1", message: "hi" })
    await h.gate.answer("allow-once")
    await once
    expect(h.sent).toHaveLength(1)
    expect(h.gate.approved.approved("a")).toBe(false)
    const controller = new AbortController()
    const stopped = h.call(
      "session_send",
      { session_id: "ws1", message: "again" },
      controller.signal,
    )
    await new Promise((resolve) => setTimeout(resolve, 0))
    controller.abort()
    await expect(stopped).rejects.toThrow("withdrawn before an answer")
    const turn = h.call("session_read", { session_id: "ws1" })
    await h.gate.answer("allow-turn")
    await turn
    await h.call("session_send", { session_id: "ws1", message: "more" })
    expect(h.gate.opened).toHaveLength(3)
    expect((await h.call("session_list", {})).text).toContain("- ws1")
    h.gate.unseen()
    await expect(h.call("session_read", { session_id: "ws1" })).rejects.toThrow("saw start")
  })
})
