import { describe, expect, it } from "vitest"
import type { BotChannelCapabilities, BotChannelOutput } from "../src/contract"
import { createChannelOutlets } from "../src/host/channels/outlets"
import { someChannels } from "../src/host/channels/targets"
import {
  createUndeliveredStore,
  storedOutputOf,
  type UndeliveredRecord,
  type UndeliveredReport,
} from "../src/host/channels/undelivered"
import { CAPABILITIES, memoryTable, settle } from "./channels-support"
import { writeQueue } from "./support/storage"

const reply = (id: string, text = id): BotChannelOutput => ({
  kind: "reply",
  reply: { id, text, interrupted: false },
})

const file = (name: string, bytes: number, caption?: string): BotChannelOutput => ({
  kind: "file",
  file: {
    name,
    data: new Uint8Array(bytes),
    ...(caption === undefined ? {} : { caption }),
  },
})

const report = (
  botId: string,
  channelId: string,
  output: BotChannelOutput,
  message: string,
  at: number,
): UndeliveredReport => ({ botId, channelId, output, message, at })

describe("storedOutputOf", () => {
  it("keeps a reply whole and a file by its name, its size and its caption", () => {
    expect(storedOutputOf(reply("r1", "Hello"))).toEqual({
      kind: "reply",
      reply: { id: "r1", text: "Hello", interrupted: false },
    })
    expect(storedOutputOf(file("report.txt", 40, "The report"))).toEqual({
      kind: "file",
      file: { name: "report.txt", bytes: 40, caption: "The report" },
    })
    expect(storedOutputOf(file("chart.png", 60))).toEqual({
      kind: "file",
      file: { name: "chart.png", bytes: 60 },
    })
  })

  it("keeps nothing for an output that is not a reply or a file", () => {
    expect(storedOutputOf({ kind: "turn", turn: { phase: "started" } })).toBe(undefined)
  })
})

describe("createUndeliveredStore", () => {
  function setup(kept = 200) {
    const records = memoryTable<UndeliveredRecord>()
    const store = createUndeliveredStore({ queue: writeQueue(), undeliveredRecords: records, kept })
    const changed: string[] = []
    store.subscribe((botId) => changed.push(botId))
    return { records, store, changed }
  }

  it("keeps a reply once per channel, with the latest reason and time", async () => {
    const { store, changed } = setup()
    await store.record(report("a", "discord", reply("r1", "first"), "down", 5))
    await store.record(report("a", "discord", reply("r1", "second"), "down again", 9))
    await store.record(report("a", "matrix", reply("r1", "first"), "refused", 7))
    expect(store.list("a")).toEqual([
      {
        botId: "a",
        channelId: "matrix",
        output: storedOutputOf(reply("r1", "first")),
        message: "refused",
        at: 7,
      },
      {
        botId: "a",
        channelId: "discord",
        output: storedOutputOf(reply("r1", "second")),
        message: "down again",
        at: 9,
      },
    ])
    expect(changed).toEqual(["a", "a", "a"])
  })

  it("keeps a file per channel and name, and drops what is not a reply or a file", async () => {
    const { store } = setup()
    await store.record(report("a", "discord", file("report.txt", 40), "too large", 1))
    await store.record(report("a", "discord", file("report.txt", 41, "Bigger"), "too large", 2))
    await store.record(
      report("a", "discord", { kind: "turn", turn: { phase: "started" } }, "down", 3),
    )
    expect(store.list("a")).toEqual([
      {
        botId: "a",
        channelId: "discord",
        output: { kind: "file", file: { name: "report.txt", bytes: 41, caption: "Bigger" } },
        message: "too large",
        at: 2,
      },
    ])
  })

  it("keeps the latest records of each bot, and tells each bot apart", async () => {
    const { store } = setup(2)
    await store.record(report("a", "discord", reply("r1"), "one", 1))
    await store.record(report("a", "discord", reply("r2"), "two", 2))
    await store.record(report("b", "discord", reply("r1"), "other", 3))
    await store.record(report("a", "discord", reply("r3"), "three", 4))
    expect(store.list("a").map((record) => record.at)).toEqual([2, 4])
    expect(store.list("b").map((record) => record.at)).toEqual([3])
    expect(store.list("c")).toEqual([])
  })

  it("forgets the records of the bots that are gone", async () => {
    const { store, changed } = setup()
    await store.record(report("a", "discord", reply("r1"), "one", 1))
    await store.record(report("b", "discord", reply("r2"), "two", 2))
    await store.purge((botId) => botId === "a")
    expect(store.list("a")).toHaveLength(1)
    expect(store.list("b")).toEqual([])
    expect(changed).toEqual(["a", "b", "b"])
  })

  it("stops telling a listener once it unsubscribes", async () => {
    const { store } = setup()
    const changed: string[] = []
    const off = store.subscribe((botId) => changed.push(botId))
    await store.record(report("a", "discord", reply("r1"), "one", 1))
    off()
    await store.record(report("a", "discord", reply("r2"), "two", 2))
    expect(changed).toEqual(["a"])
  })
})

describe("the outlets' undelivered reports", () => {
  function setup(fail?: (output: BotChannelOutput) => Error | undefined) {
    const reports: UndeliveredReport[] = []
    const warnings: string[] = []
    const outlets = createChannelOutlets({
      warn: (message) => warnings.push(message),
      undelivered: (value) => reports.push(value),
      now: () => 42,
    })
    const received: { channelId: string; output: BotChannelOutput }[] = []
    const attach = (channelId: string, capabilities: BotChannelCapabilities = CAPABILITIES) => {
      const controller = new AbortController()
      outlets.attach(
        "a",
        {
          channelId,
          capabilities,
          connection: {
            async receive(output) {
              const error = fail?.(output)
              if (error !== undefined) throw error
              received.push({ channelId, output })
            },
            async close() {},
          },
        },
        controller.signal,
      )
      return controller
    }
    return { outlets, reports, warnings, received, attach }
  }

  it("tells a failed output with its bot, channel, output, reason and time", async () => {
    const { outlets, reports, warnings, attach } = setup((output) =>
      output.kind === "reply" ? new Error("down") : undefined,
    )
    attach("discord")
    outlets.publish("a", reply("r1"))
    await settle()
    expect(reports).toEqual([
      { botId: "a", channelId: "discord", output: reply("r1"), message: "down", at: 42 },
    ])
    expect(warnings).toEqual([
      'bot-core: channel "discord" of bot "a" could not show a reply: down',
    ])
  })

  it("tells a file that was too large or that the channel refused", async () => {
    const { outlets, reports, attach } = setup(() => new Error("upload refused"))
    const small: BotChannelCapabilities = { ...CAPABILITIES, files: { maxBytes: 10 } }
    attach("small", small)
    attach("broken")
    const deliveries = await outlets.sendFile("a", someChannels(["small", "broken"]), {
      name: "big.bin",
      data: new Uint8Array(50),
    })
    expect(deliveries).toEqual([
      { channelId: "small", outcome: "too-large", limit: 10 },
      { channelId: "broken", outcome: "failed", message: "upload refused" },
    ])
    expect(reports).toEqual([
      {
        botId: "a",
        channelId: "small",
        output: file("big.bin", 50),
        message: "larger than the channel's 10 byte limit",
        at: 42,
      },
      {
        botId: "a",
        channelId: "broken",
        output: file("big.bin", 50),
        message: "upload refused",
        at: 42,
      },
    ])
  })

  it("tells nothing for a channel that took the output or that takes none", async () => {
    const { outlets, reports, attach } = setup()
    attach("discord")
    attach("plain", { turns: false, interactions: [], commands: [] })
    outlets.publish("a", reply("r1"))
    await settle()
    expect(reports).toEqual([])
  })

  it("sends only to the channels the targets name", async () => {
    const { outlets, received, attach } = setup()
    attach("discord")
    attach("matrix")
    outlets.publishTargets("a", someChannels(["matrix"]), reply("r1"))
    await settle()
    expect(received).toEqual([{ channelId: "matrix", output: reply("r1") }])
    outlets.publishTargets("a", someChannels([]), reply("r2"))
    outlets.publish("a", reply("r3"))
    await settle()
    expect(received).toEqual([
      { channelId: "matrix", output: reply("r1") },
      { channelId: "discord", output: reply("r3") },
      { channelId: "matrix", output: reply("r3") },
    ])
  })
})
