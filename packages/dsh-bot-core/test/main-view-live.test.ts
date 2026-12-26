import { describe, expect, it } from "vitest"
import type {
  ChatAssistantBlock,
  ChatAssistantStep,
  ChatCall,
  ChatRunningCall,
  ChatToolData,
} from "../src/client/dsh/chat"
import { type LiveTurnSource, liveStep, streamedText } from "../src/client/main-view/live-turn"
import { processEntries } from "../src/client/main-view/process"
import { durationParts } from "../src/client/main-view/run-duration"
import { classifyTool, toolKindOf } from "../src/client/main-view/tool-kind"
import { toolRowModel } from "../src/client/main-view/tool-row"

const running = (callId: string, name: string, subCalls: ChatCall[] = []): ChatRunningCall => ({
  phase: "start",
  turn: 1,
  callId,
  name,
  argsRaw: "{}",
  subCalls,
})

const settled = (callId: string, name: string, text = "ok", isError = false): ChatCall => ({
  kind: "tool-result",
  callId,
  name,
  isError,
  call: { name, argsRaw: '{"query":"cats"}' },
  content: [{ type: "text", text }],
  subCalls: [],
})

const source = (over: Partial<LiveTurnSource>): LiveTurnSource => ({
  steps: [],
  tools: [],
  ...over,
})

const assistant = (
  step: number,
  blocks: readonly ChatAssistantBlock[],
  status: ChatAssistantStep["status"] = "running",
): ChatAssistantStep => ({ status, turn: 1, step, blocks })

const GMAIL = [{ id: "gmail", name: "Gmail" }]

describe("toolKindOf", () => {
  it("copies DSH's classification of the generic tools", () => {
    expect(classifyTool("grep")).toBe("search")
    expect(classifyTool("apply_patch")).toBe("edit")
    expect(classifyTool("run_code")).toBe("code")
    expect(classifyTool("cua_run_code")).toBe("code")
    expect(classifyTool("whatever")).toBe("others")
  })

  it("puts the bot-core kinds before DSH's, and a connector by its id prefix", () => {
    expect(toolKindOf("web_search", GMAIL)).toEqual({ kind: "web" })
    expect(toolKindOf("web_fetch", GMAIL)).toEqual({ kind: "web" })
    expect(toolKindOf("session_send", GMAIL)).toEqual({ kind: "session" })
    expect(toolKindOf("note_write", GMAIL)).toEqual({ kind: "note" })
    expect(toolKindOf("schedule_create", GMAIL)).toEqual({ kind: "schedule" })
    expect(toolKindOf("ask_user_question", GMAIL)).toEqual({ kind: "question" })
    expect(toolKindOf("gmail_send", GMAIL)).toEqual({ kind: "connector", name: "Gmail" })
    expect(toolKindOf("bash", GMAIL)).toEqual({ kind: "bash" })
    expect(toolKindOf("mystery", GMAIL)).toEqual({ kind: "other" })
  })

  it("prefers the longest connector id", () => {
    const both = [...GMAIL, { id: "gmail_work", name: "Work" }]
    expect(toolKindOf("gmail_work_send", both)).toEqual({ kind: "connector", name: "Work" })
  })
})

describe("durationParts", () => {
  it("shows minutes from 60 seconds and hours from 60 minutes, like DSH", () => {
    expect(durationParts(5_900)).toEqual([{ unit: "second", value: 5 }])
    expect(durationParts(72_000)).toEqual([
      { unit: "minute", value: 1 },
      { unit: "second", value: 12 },
    ])
    expect(durationParts(3_605_000)).toEqual([
      { unit: "hour", value: 1 },
      { unit: "minute", value: 0 },
      { unit: "second", value: 5 },
    ])
    expect(durationParts(-5)).toEqual([{ unit: "second", value: 0 }])
  })
})

describe("liveStep", () => {
  it("writes while the last streamed block is text, and thinks over reasoning", () => {
    const text = assistant(1, [{ kind: "text", text: "hi" }])
    const reasoning = assistant(1, [{ kind: "reasoning", text: "hm" }])
    expect(liveStep(source({ steps: [text] }), [])).toEqual({ kind: "writing" })
    expect(liveStep(source({ steps: [reasoning] }), [])).toEqual({ kind: "thinking" })
  })

  it("names the running tool, and the running sub call of run_code", () => {
    const inner = running("b", "gmail_send")
    const outer = running("a", "run_code", [settled("c", "bash"), inner])
    const tools = [{ root: outer }, { root: settled("d", "grep") }]
    expect(liveStep(source({ tools }), GMAIL)).toEqual({
      kind: "tool",
      tool: { kind: "connector", name: "Gmail" },
    })
  })

  it("follows a tool the model is still preparing in the partial message", () => {
    const step = assistant(2, [{ kind: "tool-call", callId: "a", name: "web_search", argsRaw: "" }])
    expect(liveStep(source({ steps: [step] }), [])).toEqual({
      kind: "tool",
      tool: { kind: "web" },
    })
  })

  it("names the running sub call of the call the partial message ends with", () => {
    const step = assistant(2, [{ kind: "tool-call", callId: "a", name: "run_code", argsRaw: "{}" }])
    const tools = [{ root: running("a", "run_code", [running("b", "web_search")]) }]
    expect(liveStep(source({ steps: [step], tools }), [])).toEqual({
      kind: "tool",
      tool: { kind: "web" },
    })
  })

  it("falls back to the last tool of the turn, then to thinking", () => {
    const tools: ChatToolData[] = [{ root: settled("a", "grep") }]
    expect(liveStep(source({ tools }), [])).toEqual({ kind: "tool", tool: { kind: "search" } })
    expect(liveStep(source({}), [])).toEqual({ kind: "thinking" })
  })

  it("ignores the settled and interrupted messages of the turn", () => {
    const steps = [
      assistant(1, [{ kind: "text", text: "x" }], "settled"),
      assistant(2, [{ kind: "text", text: "y" }], "interrupted"),
    ]
    expect(liveStep(source({ steps }), [])).toEqual({ kind: "thinking" })
    expect(streamedText(source({ steps }))).toBeUndefined()
  })

  it("follows the running message after settled ones", () => {
    const steps = [
      assistant(1, [{ kind: "reasoning", text: "r" }], "settled"),
      assistant(2, [{ kind: "text", text: "now" }]),
    ]
    expect(liveStep(source({ steps }), [])).toEqual({ kind: "writing" })
    expect(streamedText(source({ steps }))).toBe("now")
  })
})

describe("streamedText", () => {
  it("joins the text blocks of this turn and skips blank ones", () => {
    const step = assistant(1, [
      { kind: "reasoning", text: "r" },
      { kind: "text", text: "one" },
      { kind: "text", text: "  " },
      { kind: "text", text: "two" },
    ])
    expect(streamedText(source({ steps: [step] }))).toBe("one\n\ntwo")
    expect(streamedText(source({ steps: [assistant(1, [])] }))).toBeUndefined()
  })
})

describe("processEntries", () => {
  const step = (
    n: number,
    blocks: readonly ChatAssistantBlock[],
    status: "settled" | "running" = "settled",
  ) => ({
    status,
    turn: 1,
    step: n,
    blocks,
  })

  it("orders reasoning, mid-turn text and tools by step, and drops the answer text", () => {
    const entries = processEntries(
      [
        step(2, [{ kind: "text", text: "final answer" }]),
        step(1, [
          { kind: "reasoning", text: "plan" },
          { kind: "text", text: "looking" },
          { kind: "tool-call", callId: "a", name: "grep", argsRaw: "{}" },
        ]),
      ],
      [{ root: settled("a", "grep") }],
    )
    expect(entries.map((entry) => entry.kind)).toEqual(["reasoning", "text", "tool"])
  })

  it("keeps a tool whose step left the window, and marks the streaming reasoning", () => {
    const entries = processEntries(
      [step(1, [{ kind: "reasoning", text: "now" }], "running")],
      [{ root: settled("z", "bash") }],
    )
    expect(entries).toMatchObject([
      { kind: "reasoning", running: true },
      { kind: "tool", key: "z" },
    ])
  })

  it("groups consecutive failures of the same tool", () => {
    const entries = processEntries(
      [],
      [
        { root: settled("a", "note_write", "bad", true) },
        { root: settled("b", "note_write", "bad", true) },
        { root: settled("c", "note_write", "bad", true) },
      ],
    )
    expect(entries).toMatchObject([
      {
        kind: "tool-failures",
        name: "note_write",
        calls: [{ callId: "a" }, { callId: "b" }, { callId: "c" }],
      },
    ])
  })

  it("keeps a single failure and different tools apart", () => {
    const single = processEntries([], [{ root: settled("a", "note_write", "bad", true) }])
    expect(single.map((entry) => entry.kind)).toEqual(["tool"])
    const different = processEntries(
      [],
      [
        { root: settled("a", "note_write", "bad", true) },
        { root: settled("b", "bash", "bad", true) },
      ],
    )
    expect(different.map((entry) => entry.kind)).toEqual(["tool", "tool"])
  })
})

describe("toolRowModel", () => {
  it("summarises the arguments and flattens the result", () => {
    expect(toolRowModel(settled("a", "web_search", "found"))).toMatchObject({
      variant: "search",
      state: "ok",
      summary: "cats",
      output: "found",
    })
  })

  it("tells a running, a failed and a stopped call apart", () => {
    expect(toolRowModel(running("a", "bash")).state).toBe("running")
    expect(toolRowModel({ ...running("a", "bash"), phase: "preparing" }).state).toBe("preparing")
    expect(toolRowModel(settled("a", "bash", "bad", true)).state).toBe("error")
    const stopped: ChatCall = { ...settled("a", "bash"), error: { name: "E", code: "interrupted" } }
    expect(toolRowModel(stopped).state).toBe("stopped")
  })

  it("joins result blocks without doubling a newline the earlier block ends with", () => {
    const call: ChatCall = {
      ...settled("a", "bash"),
      content: [
        { type: "text", text: "first\n" },
        { type: "text", text: "second" },
      ],
    }
    expect(toolRowModel(call).output).toBe("first\nsecond")
  })

  it("shows the program of run_code as its input", () => {
    const call: ChatCall = {
      ...settled("a", "run_code"),
      call: { name: "run_code", argsRaw: '{"code":"return 1"}' },
    }
    expect(toolRowModel(call).input).toBe("return 1")
  })
})
