import { describe, expect, it } from "vitest"
import type { LoggedEvent } from "../src/host/conversations/history"
import { progressOf } from "../src/host/managed/activity"
import { fetchSourceIn, presentedIn } from "../src/host/managed/deliverables"
import { headText, type SessionHead } from "../src/host/managed/head"
import { observedSessionOf } from "../src/host/managed/observed"
import { queueOf } from "../src/host/managed/queue"
import { durationText, figuresOf, figuresText } from "../src/host/managed/stats"
import { subagentAt, subagentsOf } from "../src/host/managed/subagents"

const event = (seq: number, type: string, data: unknown, time = seq * 1000): LoggedEvent => ({
  type,
  seq,
  time,
  data,
})

describe("what a session observes in DSH", () => {
  it("reads the projections bot-core uses under its own names, leaving out the ones DSH has not", () => {
    const observed = observedSessionOf({
      sessionStats: {
        turns: 2,
        steps: 5,
        llmMs: 4000,
        toolMs: 1000,
        ttftMs: 900,
        ttftSteps: 3,
        decodeMs: 2000,
        decodeTokens: 100,
      },
      modelSelection: { lastUsed: { provider: "p", model: "m" }, next: null },
      goal: null,
      inbox: { "next-turn": [], "next-step": [] },
      subagentCatalog: [
        { id: "c1", createdAt: 1, mode: "continuable", label: "Look", name: "look" },
      ],
      title: "ignored",
    })
    expect(observed).toEqual({
      stats: {
        turns: 2,
        steps: 5,
        llmMs: 4000,
        toolMs: 1000,
        ttftMs: 900,
        ttftSteps: 3,
        decodeMs: 2000,
        decodeTokens: 100,
      },
      modelSelection: { lastUsed: { provider: "p", model: "m" }, next: null },
      goal: null,
      inbox: { nextTurn: [], nextStep: [] },
      catalog: [{ id: "c1", mode: "continuable", label: "Look", name: "look" }],
    })
    expect(observedSessionOf({})).toEqual({})
  })

  it("fails when a projection does not have the shape bot-core reads", () => {
    expect(() => observedSessionOf({ sessionStats: { turns: "2" } })).toThrow(
      "DSH's session projections do not have the expected shape: sessionStats.turns",
    )
    expect(() => observedSessionOf(undefined)).toThrow("expected shape")
  })
})

describe("what a session is doing now", () => {
  it("names the open turn, its step and the tools without a result yet", () => {
    const events = [
      event(1, "turn/start", { turn: 1 }),
      event(2, "turn/end", { turn: 1, reason: { kind: "completed" } }),
      event(3, "turn/start", { turn: 2 }),
      event(4, "step/start", { turn: 2, step: 1 }),
      event(5, "tool/call", { turn: 2, step: 1, callId: "c1", name: "bash", arguments: "{}" }),
      event(6, "tool/call", { turn: 2, step: 1, callId: "c2", name: "read", arguments: "{}" }),
      event(7, "tool/result", { turn: 2, step: 1, message: { toolCallId: "c1" } }),
      event(8, "step/start", { turn: 2, step: 2 }),
      event(9, "tool/call", { turn: 2, step: 2, callId: "c3", name: "web_fetch", arguments: "{}" }),
    ]
    expect(progressOf(events)).toEqual({
      turn: 2,
      step: 2,
      pending: [
        { callId: "c2", name: "read", since: 6000 },
        { callId: "c3", name: "web_fetch", since: 9000 },
      ],
    })
    expect(progressOf(events.slice(0, 2))).toBeUndefined()
    expect(progressOf([event(1, "turn/start", { turn: 1 })])).toEqual({ turn: 1, pending: [] })
  })
})

describe("a session's figures", () => {
  const stats = {
    turns: 3,
    steps: 17,
    llmMs: 62_000,
    toolMs: 30_000,
    ttftMs: 3600,
    ttftSteps: 3,
    decodeMs: 4000,
    decodeTokens: 168,
  }

  it("works out the speed, the first-token time and the context use", () => {
    const figures = figuresOf({
      stats,
      modelSelection: { lastUsed: { provider: "p", model: "m" }, next: null },
      pressure: { pressureTokens: 12_000, contextWindow: 128_000 },
    })
    expect(figures).toEqual({
      model: "p/m",
      context: { tokens: 12_000, window: 128_000, percent: 9.375 },
      tokensPerSecond: 42,
      firstTokenMs: 1200,
      turns: 3,
      steps: 17,
      modelMs: 62_000,
      toolMs: 30_000,
    })
    expect(figuresText(figures)).toBe(
      "Figures: model p/m; context 12000 of 128000 tokens (9%); 42.0 tok/s; first token after 1.2 s on average; 3 turns, 17 steps; model time 1 min 2 s, tool time 30 s.",
    )
  })

  it("leaves out what has no value yet", () => {
    const figures = figuresOf({
      stats: { ...stats, ttftSteps: 0, ttftMs: 0, decodeMs: 0, decodeTokens: 0 },
      modelSelection: { lastUsed: null, next: null },
      pressure: { pressureTokens: 500 },
    })
    expect(figures).toEqual({
      context: { tokens: 500 },
      turns: 3,
      steps: 17,
      modelMs: 62_000,
      toolMs: 30_000,
    })
    expect(figuresText(figures)).toBe(
      "Figures: context 500 tokens; 3 turns, 17 steps; model time 1 min 2 s, tool time 30 s.",
    )
    expect(figuresOf({})).toEqual({})
    expect(figuresText({})).toBeUndefined()
  })

  it("words a duration in seconds, minutes and hours", () => {
    expect(durationText(400)).toBe("0.4 s")
    expect(durationText(12_400)).toBe("12 s")
    expect(durationText(185_000)).toBe("3 min 5 s")
    expect(durationText(3_720_000)).toBe("1 h 2 min")
  })
})

describe("a session's queue", () => {
  const item = (id: string, text: string, principal?: unknown, kind = "user") => ({
    id,
    content: [{ type: "text", text }],
    source: { kind, ...(principal === undefined ? {} : { principal }) },
  })

  it("lists the steering messages first, with who sent each and its first line", () => {
    expect(
      queueOf(
        {
          nextTurn: [
            item("m1", "\n  Fix the test\nthen push"),
            item("m2", "From me", { kind: "dsh-bot", botId: "a", via: "main" }),
          ],
          nextStep: [
            item("m3", "x".repeat(200), { kind: "dsh-bot", botId: "b", via: "main" }),
            { id: "m4", content: [{ type: "image" }], source: { kind: "bot-schedule" } },
          ],
        },
        "a",
      ),
    ).toEqual([
      { id: "m3", mode: "steer", sender: "other", firstLine: `${"x".repeat(119)}…` },
      { id: "m4", mode: "steer", sender: "other" },
      { id: "m1", mode: "queue", sender: "owner", firstLine: "Fix the test" },
      { id: "m2", mode: "queue", sender: "you", firstLine: "From me" },
    ])
  })
})

describe("a session's subagents", () => {
  const observed = {
    root: {
      catalog: [
        { id: "c1", mode: "continuable" as const, label: "Look", name: "look" },
        { id: "c2", mode: "one-shot" as const, label: "Once" },
        { id: "c3", mode: "external" as const, name: "far" },
      ],
    },
    c1: {
      catalog: [{ id: "c4", mode: "continuable" as const, label: "Deep", name: "deep" }],
      timing: { settledMs: 5000, active: { since: 10_000, through: 12_000 } },
    },
    c2: { catalog: [], timing: { settledMs: 3000, lastTurnCompleted: true } },
    c4: {
      catalog: [{ id: "c1", mode: "continuable" as const, label: "Loop", name: "loop" }],
      timing: { settledMs: 0, active: { since: 1000, through: 4000 } },
    },
  }

  it("walks the catalogs in order, with paths, modes, running and time until now or the last event, reading each once", async () => {
    const reads: string[] = []
    const rows = await subagentsOf(
      async (sessionId) => {
        reads.push(sessionId)
        if (sessionId === "c5") throw new Error("corrupt")
        return observed[sessionId as keyof typeof observed]
      },
      "root",
      observed.root.catalog,
      { now: 20_000, running: (sessionId) => sessionId === "c1" },
    )
    expect(reads).toEqual(["c1", "c4", "c2"])
    expect(rows).toEqual([
      {
        sessionId: "c1",
        parentId: "root",
        depth: 1,
        path: "look",
        name: "look",
        label: "Look",
        mode: "continuable",
        running: true,
        elapsedMs: 15_000,
      },
      {
        sessionId: "c4",
        parentId: "c1",
        depth: 2,
        path: "look/deep",
        name: "deep",
        label: "Deep",
        mode: "continuable",
        running: false,
        elapsedMs: 3000,
      },
      {
        sessionId: "c2",
        parentId: "root",
        depth: 1,
        label: "Once",
        mode: "one-shot",
        running: false,
        elapsedMs: 3000,
      },
      { sessionId: "c3", parentId: "root", depth: 1, path: "far", name: "far", mode: "external" },
    ])
    expect(subagentAt(rows, "look/deep")?.sessionId).toBe("c4")
    expect(subagentAt(rows, "c2")?.sessionId).toBe("c2")
    expect(subagentAt(rows, "deep")).toBeUndefined()
  })

  it("marks a child whose catalog cannot be read, and goes on with the others", async () => {
    const rows = await subagentsOf(
      async () => {
        throw new Error("corrupt")
      },
      "root",
      [
        { id: "c1", mode: "one-shot", label: "Once" },
        { id: "c2", mode: "unknown" },
      ],
      { now: 0, running: () => false },
    )
    expect(rows).toEqual([
      {
        sessionId: "c1",
        parentId: "root",
        depth: 1,
        label: "Once",
        mode: "one-shot",
        unreadable: "corrupt",
      },
      { sessionId: "c2", parentId: "root", depth: 1, mode: "unknown", unreadable: "corrupt" },
    ])
  })
})

describe("files a session holds", () => {
  const image = {
    attachmentId: "img1",
    mediaType: "image/png",
    bytes: 2048,
    width: 10,
    height: 10,
    name: "shot.png",
  }
  const file = { attachmentId: "f1", name: "r.pdf", bytes: 30 }
  const events = [
    event(1, "user/message", {
      id: "u1",
      role: "user",
      content: [{ type: "image", attachment: image }],
    }),
    event(2, "assistant/message", {
      message: { id: "a1", content: [{ type: "text", text: "ok" }] },
    }),
    event(3, "tool/result", {
      message: { id: "t1", content: [{ type: "file", attachment: file }] },
    }),
    event(4, "deliverables/presented", {
      turn: 2,
      callId: "c1",
      files: [{ path: "/w/out/report.pdf", description: " The report " }, { path: "/w/b.txt" }],
    }),
  ]

  it("numbers each presented file by its event and place", () => {
    expect(presentedIn(events)).toEqual([
      {
        id: "presented-4-1",
        path: "/w/out/report.pdf",
        name: "report.pdf",
        description: "The report",
        turn: 2,
      },
      { id: "presented-4-2", path: "/w/b.txt", name: "b.txt", turn: 2 },
    ])
  })

  it("finds an attachment or a presented file by its id, and nothing else", () => {
    expect(fetchSourceIn(events, "img1")).toEqual({
      kind: "image",
      ref: image,
      name: "shot.png",
      bytes: 2048,
    })
    expect(fetchSourceIn(events, "f1")).toEqual({
      kind: "file",
      ref: file,
      name: "r.pdf",
      bytes: 30,
    })
    expect(fetchSourceIn(events, "presented-4-2")).toEqual({
      kind: "presented",
      file: { id: "presented-4-2", path: "/w/b.txt", name: "b.txt", turn: 2 },
    })
    expect(fetchSourceIn(events, "presented-4-3")).toBeUndefined()
    expect(fetchSourceIn(events, "/etc/passwd")).toBeUndefined()
  })

  it("names an image without a name after its id and type", () => {
    const unnamed = { ...image, name: undefined, attachmentId: "img2", mediaType: "image/jpeg" }
    expect(
      fetchSourceIn(
        [event(1, "user/message", { content: [{ type: "image", attachment: unnamed }] })],
        "img2",
      ),
    ).toMatchObject({ kind: "image", name: "img2.jpg" })
  })
})

describe("the head of a session read", () => {
  it("puts what it does now, its queue, figures, goal, subagents and presented files in order", () => {
    const head: SessionHead = {
      progress: { turn: 4, step: 3, pending: [{ callId: "c1", name: "bash", since: 1000 }] },
      queue: [{ id: "m1", mode: "queue", sender: "owner", firstLine: "Also fix lint" }],
      figures: { model: "p/m", turns: 4, steps: 9, modelMs: 1000, toolMs: 2000 },
      goal: {
        id: "g1",
        revision: 3,
        objective: "Make CI green",
        phase: "blocked",
        blockedReason: "needs a token",
        rounds: 2,
        maxRounds: 10,
      },
      subagents: [
        {
          sessionId: "c1",
          parentId: "s1",
          depth: 1,
          path: "look",
          name: "look",
          label: "Look",
          mode: "continuable",
          running: true,
          elapsedMs: 62_000,
        },
        { sessionId: "c2", parentId: "c1", depth: 2, mode: "one-shot", unreadable: "corrupt" },
      ],
      presented: [{ id: "presented-4-1", path: "/w/report.pdf", name: "report.pdf", turn: 2 }],
    }
    expect(headText(head, 13_000)).toBe(
      [
        "Now: turn 4, step 3; tools without a result yet: bash (12 s).",
        "Queue:",
        "- m1 queue, from your owner: Also fix lint",
        "Figures: model p/m; 4 turns, 9 steps; model time 1.0 s, tool time 2.0 s.",
        'Goal g1 (revision 3): blocked (needs a token), round 2 of 10: "Make CI green"',
        "Subagents (read one with subagent=<path or session id>):",
        '- look "Look" (continuable, c1): running, 1 min 2 s',
        "  - c2 (one-shot): could not be read: corrupt",
        "Presented files (fetch one with session_fetch):",
        "- presented-4-1 report.pdf at /w/report.pdf",
      ].join("\n"),
    )
    expect(headText({ subagents: [], presented: [] }, 0)).toBe("")
  })
})
