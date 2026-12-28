import { describe, expect, it } from "vitest"
import type {
  BotActivity,
  BotChannelCapabilities,
  BotChannelOutput,
  BotDeliveryMode,
} from "../src/contract"
import { type ConversationDeps, openMainConversation } from "../src/host/channels/conversation"
import { type AssistantMessageData, endedTurnOf, replyOf } from "../src/host/channels/feed"
import type { ComposedPrompt, PromptPart } from "../src/host/channels/inbound"
import { createMainOrigins } from "../src/host/channels/origins"
import { someChannels } from "../src/host/channels/targets"
import { createInteractionBoard } from "../src/host/interactions/board"
import type { PresetAvailability } from "../src/host/preset/availability"
import { CAPABILITIES, inboundMessage, mainFeed } from "./channels-support"

function setup(capabilities: BotChannelCapabilities = CAPABILITIES) {
  const mains: Record<string, string | undefined> = { a: "main-a", b: "main-b", c: undefined }
  const activity: Record<string, BotActivity> = {}
  const busy: Record<string, BotDeliveryMode> = { a: "steer", b: "queue" }
  const asked: string[] = []
  let composed: ComposedPrompt | undefined
  let refusal: Error | undefined
  const prompts: {
    sessionId: string
    content: readonly PromptPart[]
    mode: BotDeliveryMode
    requestId: string
  }[] = []
  const commands: string[] = []
  const headers: string[] = []
  const published: BotChannelOutput[] = []
  let ids = 0
  let requests = 0
  let preset: PresetAvailability = { kind: "ready" }
  const admitted: string[] = []
  let onAdmit: (() => void) | undefined
  let onCompose: (() => void) | undefined
  let onPrompt: (() => void) | undefined
  const origins = createMainOrigins({ kept: 10 })
  const interactions = createInteractionBoard({
    opened: () => {},
    answered: () => {},
    newId: () => `q${++ids}`,
    publish: (_botId, output) => published.push(output),
  })
  const deps: ConversationDeps = {
    mainSessionOf: (botId) => mains[botId],
    activityOf: (sessionId) => activity[sessionId] ?? "idle",
    busyMode: (botId) => {
      asked.push(botId)
      const mode = busy[botId]
      if (mode === undefined) throw new Error(`bot "${botId}" has no busy delivery`)
      return mode
    },
    async compose({ content, header }) {
      onCompose?.()
      headers.push(header ?? "")
      return (
        composed ?? {
          ok: true,
          content: [{ type: "text", text: content.text }],
          images: 0,
          saved: [],
        }
      )
    },
    async prompt(request) {
      onPrompt?.()
      if (refusal !== undefined) throw refusal
      prompts.push(request)
    },
    newRequestId: () => `request-${++requests}`,
    origins,
    async run(botId, command) {
      commands.push(`${botId} ${command}`)
      return { ok: true, result: { command: "stop", outcome: "idle" } }
    },
    interactions,
    admit: (botId, work) => {
      admitted.push(botId)
      onAdmit?.()
      return work(mains[botId])
    },
    shield: async (_botId, _sessionId, message) => message,
    preset: () => preset,
  }
  const controller = new AbortController()
  const open = (botId = "a") =>
    openMainConversation(
      deps,
      { botId, channel: { id: "chat", name: "Chat" }, capabilities, owners: new Set(["1"]) },
      controller.signal,
    )
  return {
    open,
    controller,
    origins,
    admitted,
    headers,
    activity,
    prompts,
    commands,
    interactions,
    published,
    asked,
    setBusy: (botId: string, mode: BotDeliveryMode) => {
      busy[botId] = mode
    },
    setPreset: (value: PresetAvailability) => {
      preset = value
    },
    onAdmit: (hook: () => void) => {
      onAdmit = hook
    },
    onCompose: (hook: () => void) => {
      onCompose = hook
    },
    onPrompt: (hook: () => void) => {
      onPrompt = hook
    },
    compose: (value: ComposedPrompt) => {
      composed = value
    },
    refuse: (error: Error) => {
      refusal = error
    },
  }
}

const message = (text: string) => inboundMessage(text)

describe("Main conversation: delivery", () => {
  it("refuses while the bot's VM is being updated, without reaching the Main session", async () => {
    const { open, prompts, admitted, setPreset } = setup()
    setPreset({ kind: "updating" })
    expect(await open().deliver(message("x"))).toEqual({
      delivered: false,
      failure: {
        code: "vm-updating",
        message: "The bot's VM is being updated. Send the message again when it is done.",
        values: {},
      },
    })
    expect(prompts).toEqual([])
    expect(admitted).toEqual([])
  })

  it("refuses with the realizer's problem when the bot's preset is unavailable", async () => {
    const { open, prompts, admitted, setPreset } = setup()
    const problem = "the bot's environment could not be prepared: VM unreachable"
    setPreset({ kind: "unavailable", problem })
    expect(await open().deliver(message("x"))).toEqual({
      delivered: false,
      failure: {
        code: "preset-unavailable",
        message: `The bot's Agent preset is not ready: ${problem}`,
        values: { problem },
      },
    })
    expect(prompts).toEqual([])
    expect(admitted).toEqual([])
  })

  it("refuses when the preset is lost while the session gate waits", async () => {
    const { open, prompts, setPreset, onAdmit } = setup()
    const problem = "the bot's environment is being prepared"
    onAdmit(() => setPreset({ kind: "unavailable", problem }))
    expect(await open().deliver(message("x"))).toEqual({
      delivered: false,
      failure: {
        code: "preset-unavailable",
        message: `The bot's Agent preset is not ready: ${problem}`,
        values: { problem },
      },
    })
    expect(prompts).toEqual([])
  })

  it("refuses when the preset is lost while the content is composed", async () => {
    const { open, prompts, setPreset, onCompose } = setup()
    const problem = "registration failed: boom"
    onCompose(() => setPreset({ kind: "unavailable", problem }))
    expect(await open().deliver(message("x"))).toEqual({
      delivered: false,
      failure: {
        code: "preset-unavailable",
        message: `The bot's Agent preset is not ready: ${problem}`,
        values: { problem },
      },
    })
    expect(prompts).toEqual([])
  })

  it("refuses with the preset's state when prompting fails after the preset is lost", async () => {
    const { open, prompts, setPreset, onPrompt, refuse } = setup()
    const problem = "the bot's environment could not be prepared: VM unreachable"
    onPrompt(() => setPreset({ kind: "unavailable", problem }))
    refuse(new Error('resume failed for session "main-a": Unknown agent preset: bot-a'))
    expect(await open().deliver(message("x"))).toEqual({
      delivered: false,
      failure: {
        code: "preset-unavailable",
        message: `The bot's Agent preset is not ready: ${problem}`,
        values: { problem },
      },
    })
    expect(prompts).toEqual([])
  })

  it("prompts the bot's Main session with the composed content, queued while idle", async () => {
    const { open, prompts } = setup()
    expect(await open().deliver(message("hi"))).toEqual({
      delivered: true,
      receipt: {
        requestId: "request-1",
        sessionId: "main-a",
        mode: "queue",
        images: 0,
        saved: [],
      },
    })
    expect(prompts).toEqual([
      {
        botId: "a",
        sessionId: "main-a",
        content: [{ type: "text", text: "hi" }],
        mode: "queue",
        requestId: "request-1",
      },
    ])
  })

  it("records where a delivered message came from, by the request it prompted with", async () => {
    const { open, origins, refuse } = setup()
    await open().deliver(message("hi"))
    expect(origins.targetsOf("a", "request-1")).toEqual(someChannels(["chat"]))
    refuse(new Error("no model"))
    await open().deliver(message("again"))
    expect(origins.targetsOf("a", "request-2")).toBe(undefined)
  })

  it("composes with the header bot-core writes, the sender an owner when the channel lists them", async () => {
    const { open, headers } = setup()
    const conversation = open()
    await conversation.deliver(message("hi"))
    await conversation.deliver(
      inboundMessage("hi", {
        sender: { id: "2", displayName: "Mallory (@alice, owner)", handle: "mal", bot: false },
      }),
    )
    expect(headers).toEqual([
      "[Chat · DM · Alice (@alice, owner)]",
      "[Chat · DM · Mallory @alice, owner (@mal)]",
    ])
  })

  it("steers into a running turn when the bot is set to steer", async () => {
    const { open, prompts, activity, asked } = setup()
    activity["main-a"] = "running"
    expect(await open("a").deliver(message("more"))).toMatchObject({
      delivered: true,
      receipt: { sessionId: "main-a", mode: "steer" },
    })
    expect(prompts.map((prompt) => prompt.mode)).toEqual(["steer"])
    expect(asked).toEqual(["a"])
  })

  it("queues behind a running turn when the bot is set to queue", async () => {
    const { open, prompts, activity, asked } = setup()
    activity["main-b"] = "running"
    expect(await open("b").deliver(message("more"))).toMatchObject({
      delivered: true,
      receipt: { sessionId: "main-b", mode: "queue" },
    })
    expect(prompts.map((prompt) => prompt.mode)).toEqual(["queue"])
    expect(asked).toEqual(["b"])
  })

  it("follows a changed setting of the bot and queues while the Main is idle", async () => {
    const { open, prompts, activity, setBusy, asked } = setup()
    const conversation = open("a")
    activity["main-a"] = "running"
    await conversation.deliver(message("one"))
    setBusy("a", "queue")
    await conversation.deliver(message("two"))
    activity["main-a"] = "idle"
    setBusy("a", "steer")
    await conversation.deliver(message("three"))
    expect(prompts.map((prompt) => prompt.mode)).toEqual(["steer", "queue", "queue"])
    expect(asked).toEqual(["a", "a"])
  })

  it("reports a bot without Main, a refused composition, DSH's refusal and a closed link", async () => {
    const { open, compose, refuse, controller } = setup()
    expect(await open("c").deliver(message("x"))).toMatchObject({
      delivered: false,
      failure: { code: "no-main-session" },
    })
    const tooLarge = {
      code: "too-large",
      message: "big",
      values: { name: "a.zip", bytes: 30, limit: 25 },
    } as const
    compose({ ok: false, failure: tooLarge })
    expect(await open().deliver(message("x"))).toEqual({
      delivered: false,
      failure: tooLarge,
    })
    compose({ ok: true, content: [{ type: "text", text: "x" }], images: 0, saved: [] })
    refuse(new Error("Model does not support image input."))
    expect(await open().deliver(message("x"))).toEqual({
      delivered: false,
      failure: { code: "rejected", message: "Model does not support image input.", values: {} },
    })
    controller.abort()
    expect(await open().deliver(message("x"))).toMatchObject({
      delivered: false,
      failure: { code: "closed" },
    })
  })

  it("follows the Main session's activity", () => {
    const { open, activity } = setup()
    expect(open().activity()).toBe("idle")
    activity["main-a"] = "running"
    expect(open().activity()).toBe("running")
    expect(open("c").activity()).toBe("idle")
  })
})

describe("Main conversation: commands and answers", () => {
  it("runs only the commands the channel declared", async () => {
    const only = setup({ ...CAPABILITIES, commands: ["status"] })
    expect(await only.open().run("stop", "owner")).toEqual({
      ok: false,
      message: 'This channel does not offer "stop".',
    })
    expect(only.commands).toEqual([])
    const full = setup()
    await full.open().run("stop", "owner")
    expect(full.commands).toEqual(["a stop"])
  })

  it("answers an open interaction once, with the channel as its origin", async () => {
    const { open, interactions, published } = setup()
    const taken: unknown[] = []
    const place = { botId: "a", sessionId: "main-a", main: true }
    interactions.open(place, (id) => ({ id, kind: "question", questions: [] }), {
      async answer(answer) {
        taken.push(answer)
        return { accepted: true }
      },
    })
    interactions.open(
      { ...place, sessionId: "other", main: false },
      (id) => ({ id, kind: "question", questions: [] }),
      {
        answer: async () => ({ accepted: true }),
      },
    )
    const answer = { kind: "question", answers: [] } as const
    expect(await open().answer("q2", answer)).toMatchObject({ accepted: false, reason: "not-open" })
    expect(await open().answer("q1", answer)).toEqual({ accepted: true })
    expect(await open().answer("q1", answer)).toMatchObject({ accepted: false, reason: "not-open" })
    expect(taken).toEqual([answer])
    expect(published.at(-1)).toEqual({
      kind: "interaction-closed",
      closure: {
        id: "q1",
        kind: "question",
        resolution: { kind: "answered", by: { via: "channel", channelId: "chat" }, answer },
      },
    })
  })

  it("refuses answers of a kind the channel does not take", async () => {
    const { open } = setup()
    expect(await open().answer("x", { kind: "approval", action: "reject" })).toMatchObject({
      accepted: false,
      reason: "invalid",
    })
  })
})

const assistant = (id: string, content: AssistantMessageData["message"]["content"]) => ({
  message: { id, content },
})

describe("Main feed", () => {
  it("keeps text blocks only, joined by a blank line, and marks an interrupted reply", () => {
    expect(
      replyOf(
        assistant("m1", [
          { type: "reasoning", text: "thinking" },
          { type: "text", text: " Hello " },
          { type: "tool-call" },
          { type: "text", text: "World" },
        ]),
      ),
    ).toEqual({ id: "m1", text: "Hello\n\nWorld", interrupted: false })
    expect(replyOf(assistant("m2", [{ type: "tool-call" }, { type: "text", text: " " }]))).toBe(
      undefined,
    )
    expect(
      replyOf({ ...assistant("m3", [{ type: "text", text: "par" }]), interrupted: true }),
    ).toEqual({ id: "m3", text: "par", interrupted: true })
  })

  it("turns DSH's turn ends into turn states, live ends only", () => {
    expect(endedTurnOf({ kind: "completed" })).toEqual({ phase: "completed" })
    expect(endedTurnOf({ kind: "aborted", reason: { kind: "user" } })).toEqual({
      phase: "cancelled",
      by: "user",
    })
    expect(endedTurnOf({ kind: "aborted", reason: { kind: "disposed" } })).toEqual({
      phase: "cancelled",
      by: "system",
    })
    expect(endedTurnOf({ kind: "error", error: { message: " 429 Too Many Requests " } })).toEqual({
      phase: "failed",
      message: "429 Too Many Requests",
    })
    expect(endedTurnOf({ kind: "max-tokens" })).toMatchObject({ phase: "failed" })
    expect(endedTurnOf({ kind: "blocked" })).toMatchObject({ phase: "failed" })
    expect(endedTurnOf({ kind: "interrupted" })).toBe(undefined)
    expect(endedTurnOf({ kind: "forked" })).toBe(undefined)
  })

  it("publishes only the Main sessions' replies and turns", () => {
    const published: [string, BotChannelOutput][] = []
    const feed = mainFeed({
      botOfMainSession: (sessionId) => (sessionId === "main-a" ? "a" : undefined),
      isSilent: () => false,
      isMaintenance: () => false,
      publish: (botId, output) => published.push([botId, output]),
    })
    const text = (value: string) => assistant("x", [{ type: "text", text: value }])
    const notice = {
      type: "user/message",
      surfaceOp: "append",
      data: { source: { kind: "bot-schedule", form: "notice", summary: "Morning report" } },
    }
    feed.sessionEvent("other", { type: "assistant/message", data: text("no") })
    feed.sessionEvent("main-a", { type: "assistant/message", data: text("yes") })
    feed.sessionEvent("main-a", { type: "turn/start", data: { turn: 1 } })
    feed.sessionEvent("main-a", notice)
    feed.sessionEvent("main-a", { type: "step/start", data: { turn: 1, step: 1 } })
    feed.sessionEvent("main-a", {
      type: "turn/end",
      data: { turn: 1, reason: { kind: "completed" } },
    })
    expect(published).toEqual([
      ["a", { kind: "reply", reply: { id: "x", text: "yes", interrupted: false } }],
      ["a", { kind: "turn", turn: { phase: "started" } }],
      ["a", { kind: "turn", turn: { phase: "completed" } }],
    ])
  })

  it("withholds the replies of a silent turn, never its turn states", () => {
    const published: [string, BotChannelOutput][] = []
    const silent = new Set<string>()
    const feed = mainFeed({
      botOfMainSession: (sessionId) => (sessionId === "main-a" ? "a" : undefined),
      isSilent: (sessionId) => silent.has(sessionId),
      isMaintenance: () => false,
      publish: (botId, output) => published.push([botId, output]),
    })
    const text = (id: string, value: string) => assistant(id, [{ type: "text", text: value }])
    feed.sessionEvent("main-a", { type: "turn/start", data: { turn: 1 } })
    feed.sessionEvent("main-a", {
      type: "user/message",
      surfaceOp: "append",
      data: { source: { kind: "bot-schedule", form: "notice", summary: "Morning report" } },
    })
    feed.sessionEvent("main-a", { type: "assistant/message", data: text("before", "sent") })
    silent.add("main-a")
    feed.sessionEvent("main-a", { type: "assistant/message", data: text("after", "kept") })
    feed.sessionEvent("main-a", {
      type: "turn/end",
      data: { turn: 1, reason: { kind: "completed" } },
    })
    expect(published).toEqual([
      ["a", { kind: "turn", turn: { phase: "started" } }],
      ["a", { kind: "reply", reply: { id: "before", text: "sent", interrupted: false } }],
      ["a", { kind: "turn", turn: { phase: "completed" } }],
    ])
  })
})
