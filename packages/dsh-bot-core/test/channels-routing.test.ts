import { describe, expect, it } from "vitest"
import type { BotChannelOutput } from "../src/contract"
import { createMainFeed } from "../src/host/channels/feed"
import { createHeldReplies } from "../src/host/channels/held-replies"
import { createMainOrigins } from "../src/host/channels/origins"
import { createPresentedFiles } from "../src/host/channels/presented"
import { createReplyRouting, messageRoleOf, targetsAfter } from "../src/host/channels/routing"
import {
  ALL_CHANNELS,
  type ChannelTargets,
  someChannels,
  targetsChannel,
} from "../src/host/channels/targets"

const channel = (...channelIds: string[]): ChannelTargets => someChannels(channelIds)

const person = (rpcId: string) => ({
  type: "user/message",
  surfaceOp: "append",
  data: { source: { kind: "user", rpcId } },
})
const notice = (kind = "bot-schedule") => ({
  type: "user/message",
  surfaceOp: "append",
  data: { source: { kind, form: "notice", summary: "Morning report" } },
})
const context = () => ({
  type: "user/message",
  surfaceOp: "append",
  data: { source: { kind: "runtime-context" } },
})

describe("channel targets", () => {
  it("names no channel, one channel or every channel, without repeats", () => {
    expect(someChannels([])).toEqual({ kind: "channels", channelIds: [] })
    expect(someChannels(["a", "b", "a"])).toEqual({ kind: "channels", channelIds: ["a", "b"] })
    expect(ALL_CHANNELS).toEqual({ kind: "all" })
    expect(targetsChannel(ALL_CHANNELS, "anything")).toBe(true)
    expect(targetsChannel(channel("a"), "a")).toBe(true)
    expect(targetsChannel(channel("a"), "b")).toBe(false)
    expect(targetsChannel(channel(), "a")).toBe(false)
  })
})

describe("targetsAfter", () => {
  const person = (from: ChannelTargets | undefined) => ({ kind: "person" as const, from })

  it("takes the first person's channels, then adds the channels that join later", () => {
    expect(targetsAfter(undefined, person(channel("a")))).toEqual(channel("a"))
    expect(targetsAfter(channel("a"), person(channel("b")))).toEqual(channel("a", "b"))
    expect(targetsAfter(channel("a"), person(channel("a")))).toEqual(channel("a"))
    expect(targetsAfter(channel(), person(channel("b")))).toEqual(channel("b"))
    expect(targetsAfter(channel("a"), person(channel()))).toEqual(channel("a"))
  })

  it("leaves the places alone for a person with no recorded place", () => {
    expect(targetsAfter(undefined, person(undefined))).toBe(undefined)
    expect(targetsAfter(channel("a"), person(undefined))).toEqual(channel("a"))
    expect(targetsAfter(channel(), person(undefined))).toEqual(channel())
  })

  it("gives a notice every channel, wherever the turn stood before", () => {
    expect(targetsAfter(undefined, { kind: "notice" })).toEqual(ALL_CHANNELS)
    expect(targetsAfter(channel("a"), { kind: "notice" })).toEqual(ALL_CHANNELS)
    expect(targetsAfter(ALL_CHANNELS, person(channel("a")))).toEqual(ALL_CHANNELS)
  })
})

describe("messageRoleOf", () => {
  const source = (value: Record<string, unknown>) => ({ source: value })

  it("tells a person's message from a notice and from the system's own messages", () => {
    expect(messageRoleOf(source({ kind: "user", rpcId: "r1" }))).toEqual({
      kind: "person",
      requestId: "r1",
    })
    expect(messageRoleOf(source({ kind: "user" }))).toEqual({ kind: "person" })
    expect(messageRoleOf(source({ kind: "bot-schedule", form: "notice" }))).toEqual({
      kind: "notice",
    })
    expect(messageRoleOf(source({ kind: "runtime-context" }))).toEqual({ kind: "other" })
    expect(messageRoleOf({})).toEqual({ kind: "other" })
    expect(messageRoleOf(undefined)).toEqual({ kind: "other" })
  })
})

describe("createReplyRouting", () => {
  it("announces the typing notice once, when the first message decides the place", () => {
    const routing = createReplyRouting()
    routing.turnStarted("main-a")
    expect(routing.targetsOf("main-a")).toEqual(ALL_CHANNELS)
    expect(routing.messageArrived("main-a", { kind: "person", from: channel("a") })).toEqual(
      channel("a"),
    )
    expect(routing.messageArrived("main-a", { kind: "person", from: channel("b") })).toBe(undefined)
    expect(routing.targetsOf("main-a")).toEqual(channel("a", "b"))
  })

  it("gives a turn its own places, and forgets them at its end", () => {
    const routing = createReplyRouting()
    routing.turnStarted("main-a")
    routing.messageArrived("main-a", { kind: "person", from: channel("a") })
    routing.turnStarted("main-b")
    routing.messageArrived("main-b", { kind: "person", from: channel("b") })
    expect(routing.targetsOf("main-a")).toEqual(channel("a"))
    expect(routing.targetsOf("main-b")).toEqual(channel("b"))
    expect(routing.turnEnded("main-b")).toEqual(channel("b"))
    expect(routing.targetsOf("main-b")).toEqual(ALL_CHANNELS)
    routing.turnStarted("main-b")
    expect(routing.messageArrived("main-b", { kind: "person", from: channel("b") })).toEqual(
      channel("b"),
    )
  })

  it("keeps the places of a turn when a person with no recorded place arrives", () => {
    const routing = createReplyRouting()
    routing.turnStarted("main-a")
    expect(routing.messageArrived("main-a", { kind: "person", from: channel("discord") })).toEqual(
      channel("discord"),
    )
    expect(routing.messageArrived("main-a", { kind: "person", from: undefined })).toBe(undefined)
    expect(routing.targetsOf("main-a")).toEqual(channel("discord"))
  })

  it("starts each turn with no place decided", () => {
    const routing = createReplyRouting()
    routing.turnStarted("main-a")
    routing.messageArrived("main-a", { kind: "person", from: channel("a") })
    routing.turnStarted("main-a")
    expect(routing.targetsOf("main-a")).toEqual(ALL_CHANNELS)
    expect(routing.messageArrived("main-a", { kind: "person", from: channel("b") })).toEqual(
      channel("b"),
    )
  })

  it("keeps every channel for a turn that a notice started", () => {
    const routing = createReplyRouting()
    routing.turnStarted("main-a")
    expect(routing.messageArrived("main-a", { kind: "notice" })).toEqual(ALL_CHANNELS)
    expect(routing.messageArrived("main-a", { kind: "person", from: channel("a") })).toBe(undefined)
    expect(routing.targetsOf("main-a")).toEqual(ALL_CHANNELS)
  })
})

describe("createMainOrigins", () => {
  it("remembers where a delivered message came from, by its request", () => {
    const origins = createMainOrigins({ kept: 10 })
    origins.remember("a", "r1", { kind: "channel", channelId: "discord" })
    origins.remember("a", "r2", { kind: "web" })
    expect(origins.targetsOf("a", "r1")).toEqual(channel("discord"))
    expect(origins.targetsOf("a", "r2")).toEqual(channel())
    expect(origins.targetsOf("a", "r3")).toBe(undefined)
    expect(origins.targetsOf("b", "r1")).toBe(undefined)
  })

  it("keeps only the latest requests of a bot", () => {
    const origins = createMainOrigins({ kept: 2 })
    origins.remember("a", "r1", { kind: "web" })
    origins.remember("a", "r2", { kind: "web" })
    origins.remember("a", "r3", { kind: "web" })
    expect(origins.targetsOf("a", "r1")).toBe(undefined)
    expect(origins.targetsOf("a", "r2")).toEqual(channel())
    origins.remember("a", "r2", { kind: "channel", channelId: "matrix" })
    expect(origins.targetsOf("a", "r2")).toEqual(channel("matrix"))
  })

  it("forgets one request, the bot, or the bots that are gone", () => {
    const origins = createMainOrigins({ kept: 10 })
    origins.remember("a", "r1", { kind: "channel", channelId: "discord" })
    origins.remember("b", "r1", { kind: "web" })
    origins.forget("a", "r1")
    expect(origins.targetsOf("a", "r1")).toBe(undefined)
    origins.remember("a", "r2", { kind: "web" })
    origins.discard("a")
    expect(origins.targetsOf("a", "r2")).toBe(undefined)
    expect(origins.targetsOf("b", "r1")).toEqual(channel())
    origins.keep((botId) => botId === "a")
    expect(origins.targetsOf("b", "r1")).toBe(undefined)
  })
})

describe("the Main feed's reply destinations", () => {
  function setup(
    options: {
      origins?: Record<string, { kind: "channel"; channelId: string } | { kind: "web" }>
    } = {},
  ) {
    const outputs: { botId: string; targets: ChannelTargets; output: BotChannelOutput }[] = []
    const files: { paths: string[]; targets: ChannelTargets }[] = []
    const routing = createReplyRouting()
    const asked: string[] = []
    const feed = createMainFeed({
      botOfMainSession: (sessionId) => (sessionId.startsWith("main-") ? "a" : undefined),
      isSilent: () => false,
      isMaintenance: () => false,
      originOf(botId, requestId) {
        const origin = options.origins?.[requestId]
        asked.push(botId + " " + requestId)
        if (origin === undefined) return undefined
        return origin.kind === "web" ? someChannels([]) : someChannels([origin.channelId])
      },
      routing,
      presented: createPresentedFiles(),
      held: createHeldReplies(),
      sequence: {
        publish: (botId, output, targets) => outputs.push({ botId, targets, output }),
        run: (_botId, work) => void work(),
      },
      deliverFiles: async (_botId, targets, presented) => {
        files.push({ paths: presented.map((file) => file.path), targets })
      },
    })
    const event = (
      sessionId: string,
      value: { type: string; surfaceOp?: string; data: unknown },
    ) => {
      feed.sessionEvent(sessionId, value)
    }
    const reply = (id: string) => ({
      type: "assistant/message",
      data: { message: { id, content: [{ type: "text", text: id }] } },
    })
    const start = (turn: number) => ({ type: "turn/start", data: { turn } })
    const end = (turn: number, kind = "completed") => ({
      type: "turn/end",
      data: { turn, reason: { kind } },
    })
    const presented = (turn: number, ...paths: string[]) => ({
      type: "deliverables/presented",
      data: { turn, callId: "c", files: paths.map((path) => ({ path })) },
    })
    return { outputs, files, asked, event, reply, start, end, presented }
  }

  it("reaches no channel for a turn written in the Web UI", () => {
    const { outputs, event, reply, start } = setup({ origins: { r1: { kind: "web" } } })
    event("main-a", start(1))
    event("main-a", person("r1"))
    event("main-a", reply("r1"))
    expect(outputs).toEqual([
      { botId: "a", targets: channel(), output: { kind: "turn", turn: { phase: "started" } } },
      {
        botId: "a",
        targets: channel(),
        output: { kind: "reply", reply: { id: "r1", text: "r1", interrupted: false } },
      },
    ])
  })

  it("reaches the channel a person wrote from", () => {
    const { outputs, event, reply, start } = setup({
      origins: { r1: { kind: "channel", channelId: "discord" } },
    })
    event("main-a", start(1))
    event("main-a", person("r1"))
    event("main-a", reply("r1"))
    expect(outputs.map((entry) => entry.targets)).toEqual([channel("discord"), channel("discord")])
    expect(outputs[0]?.output).toEqual({ kind: "turn", turn: { phase: "started" } })
  })

  it("keeps the channels of a turn when the system's own message arrives", () => {
    const { outputs, event, reply, start } = setup({
      origins: { r1: { kind: "channel", channelId: "discord" } },
    })
    event("main-a", start(1))
    event("main-a", person("r1"))
    event("main-a", context())
    event("main-a", reply("r1"))
    expect(outputs.map((entry) => entry.targets)).toEqual([channel("discord"), channel("discord")])
  })

  it("keeps a person's message with no recorded place from widening the turn", () => {
    const { outputs, event, reply, start } = setup({
      origins: { r1: { kind: "channel", channelId: "discord" } },
    })
    event("main-a", start(1))
    event("main-a", person("r1"))
    event("main-a", person("unknown"))
    event("main-a", reply("r1"))
    expect(outputs.map((entry) => entry.targets)).toEqual([channel("discord"), channel("discord")])
  })

  it("keeps the Web UI's empty set until a notice asks for every channel", () => {
    const { outputs, event, reply, start } = setup({ origins: { r1: { kind: "web" } } })
    event("main-a", start(1))
    event("main-a", person("r1"))
    event("main-a", notice())
    event("main-a", reply("r1"))
    expect(outputs.map((entry) => entry.targets)).toEqual([channel(), ALL_CHANNELS])
  })

  it("does not announce typing for a message that is neither a person nor a notice", () => {
    const { outputs, event, reply, start } = setup({
      origins: { r1: { kind: "channel", channelId: "discord" } },
    })
    event("main-a", start(1))
    event("main-a", context())
    expect(outputs).toEqual([])
    event("main-a", person("r1"))
    event("main-a", reply("r1"))
    expect(outputs.map((entry) => entry.targets)).toEqual([channel("discord"), channel("discord")])
  })

  it("keeps every channel for a notice-started turn, even when a person writes later", () => {
    const { outputs, event, reply, start } = setup({
      origins: { r2: { kind: "channel", channelId: "matrix" } },
    })
    event("main-a", start(1))
    event("main-a", notice())
    event("main-a", reply("first"))
    event("main-a", person("r2"))
    event("main-a", reply("second"))
    const replies = outputs.filter((entry) => entry.output.kind === "reply")
    expect(replies.map((entry) => entry.targets)).toEqual([ALL_CHANNELS, ALL_CHANNELS])
  })

  it("reaches every channel that joined a running turn", () => {
    const { outputs, event, reply, start } = setup({
      origins: {
        r1: { kind: "channel", channelId: "discord" },
        r2: { kind: "channel", channelId: "matrix" },
      },
    })
    event("main-a", start(1))
    event("main-a", person("r1"))
    event("main-a", reply("one"))
    event("main-a", person("r2"))
    event("main-a", reply("two"))
    const replies = outputs.filter((entry) => entry.output.kind === "reply")
    expect(replies.map((entry) => entry.targets)).toEqual([
      channel("discord"),
      channel("discord", "matrix"),
    ])
  })

  it("reaches every channel for a turn that a notice started", () => {
    const { outputs, event, reply, start } = setup()
    event("main-a", start(1))
    event("main-a", notice())
    event("main-a", reply("r1"))
    expect(outputs.map((entry) => entry.targets)).toEqual([ALL_CHANNELS, ALL_CHANNELS])
  })

  it("counts a message with no recorded place as a turn without a person", () => {
    const { outputs, event, reply, start } = setup()
    event("main-a", start(1))
    event("main-a", person("unknown"))
    event("main-a", reply("r1"))
    expect(outputs.map((entry) => entry.targets)).toEqual([ALL_CHANNELS, ALL_CHANNELS])
  })

  it("waits for the first message before it announces typing, and announces it once", () => {
    const { outputs, event, reply, start } = setup({
      origins: { r1: { kind: "channel", channelId: "discord" } },
    })
    event("main-a", start(1))
    expect(outputs).toEqual([])
    event("main-a", person("r1"))
    event("main-a", person("r1"))
    event("main-a", reply("r1"))
    expect(outputs.map((entry) => entry.output.kind)).toEqual(["turn", "reply"])
    expect(outputs[0]?.output).toEqual({ kind: "turn", turn: { phase: "started" } })
  })

  it("ignores a message the Main does not show", () => {
    const { outputs, event, reply, start } = setup({
      origins: { r1: { kind: "channel", channelId: "discord" } },
    })
    event("main-a", start(1))
    event("main-a", { ...person("r1"), surfaceOp: "skip" })
    event("main-a", reply("r1"))
    expect(outputs).toEqual([
      {
        botId: "a",
        targets: ALL_CHANNELS,
        output: { kind: "reply", reply: { id: "r1", text: "r1", interrupted: false } },
      },
    ])
  })

  it("gives the turn's files and its end the same places as its replies", async () => {
    const { outputs, files, event, reply, start, end, presented } = setup({
      origins: { r1: { kind: "channel", channelId: "discord" } },
    })
    event("main-a", start(1))
    event("main-a", person("r1"))
    event("main-a", presented(1, "/w/a.txt"))
    event("main-a", reply("r1"))
    event("main-a", end(1))
    await Promise.resolve()
    expect(files).toEqual([{ paths: ["/w/a.txt"], targets: channel("discord") }])
    expect(outputs.map((entry) => entry.output.kind)).toEqual(["turn", "reply", "turn"])
    expect(outputs.at(-1)?.targets).toEqual(channel("discord"))
    expect(outputs.at(-1)?.output).toEqual({ kind: "turn", turn: { phase: "completed" } })
  })

  it("asks where a person's message came from by its bot and its request", () => {
    const { asked, event, start } = setup()
    event("main-a", start(1))
    event("main-a", person("r9"))
    event("main-a", notice())
    expect(asked).toEqual(["a r9"])
  })
})
