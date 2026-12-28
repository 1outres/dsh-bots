import { describe, expect, it } from "vitest"
import type { BotCommandOutcome, BotDeliveryMode } from "../src/contract"
import type { MainDeliveryDeps } from "../src/host/channels/delivery"
import { composePrompt, type PromptPart } from "../src/host/channels/inbound"
import { createMainOrigins } from "../src/host/channels/origins"
import { someChannels } from "../src/host/channels/targets"
import { createMainInputPanel, WEB_INPUT_SOURCE_ID } from "../src/host/main-input/panel"
import { createInputStaging } from "../src/host/main-input/staging"
import type { PresetAvailability } from "../src/host/preset/availability"
import type { MainInputLimits } from "../src/shared/main-input"

const OWNER = { kind: "owner" }
const LIMITS: MainInputLimits = {
  maxCount: 10,
  maxFileBytes: 1024,
  maxMessageBytes: 2048,
  chunkBytes: 512,
  images: {
    mediaTypes: ["image/png"],
    maxImageBytes: 1024,
    maxImagesPerMessage: 4,
    maxMessageImageBytes: 2048,
  },
}

function setup() {
  const prompts: {
    sessionId: string
    content: readonly PromptPart[]
    mode: BotDeliveryMode
    requestId: string
  }[] = []
  const admitted: string[] = []
  const folders: string[] = []
  let running = false
  let stopFailure: BotCommandOutcome | undefined
  const busy: Record<string, BotDeliveryMode> = { a: "steer" }
  const asked: string[] = []
  let main: string | undefined = "main-a"
  let preset: PresetAvailability = { kind: "ready" }
  const stops: string[] = []
  const pendingReads: [string, string][] = []
  const pendingDiscards: [string, string][] = []
  const origins = createMainOrigins({ kept: 10 })
  const delivery: MainDeliveryDeps = {
    activityOf: () => (running ? "running" : "idle"),
    busyMode: (botId) => {
      asked.push(botId)
      const mode = busy[botId]
      if (mode === undefined) throw new Error(`bot "${botId}" has no busy delivery`)
      return mode
    },
    compose: (request, signal) =>
      composePrompt(
        {
          imageLimits: () => LIMITS.images,
          limits: { maxCount: 10, maxFileBytes: 1024, maxMessageBytes: 2048 },
          inboxOf: () => ({
            root: "/w/.inbox",
            writer: {
              async createFolder(_root, base) {
                folders.push(base)
                return `/w/.inbox/${base}`
              },
              async writeFile(folder, name) {
                return `${folder}/${name}`
              },
            },
          }),
          encodeBase64: (data) => `b64:${data.byteLength}`,
        },
        {
          botId: request.botId,
          source: request.source.id,
          capability: request.source.attachments,
          message: request.content,
          header: request.header,
        },
        signal,
      ),
    async prompt(request) {
      prompts.push(request)
    },
    newRequestId: () => "request-1",
    origins,
    admit: (botId, work) => {
      admitted.push(botId)
      return work(main)
    },
    shield: async (_botId, _sessionId, content) => ({
      ...content,
      text: content.text.replace("secret", "[withheld]"),
    }),
    preset: () => preset,
  }
  const staging = createInputStaging({
    rules: () => ({ ttlMs: 60_000, chunkBytes: 512, check: () => undefined }),
    now: () => 0,
    newId: () => "s1",
  })
  const panel = createMainInputPanel({
    delivery,
    staging,
    known: (botId) => botId === "a",
    mainSessionOf: () => main,
    activityOf: () => (running ? "running" : "idle"),
    limits: () => LIMITS,
    async stop(botId): Promise<BotCommandOutcome> {
      stops.push(botId)
      if (stopFailure !== undefined) return stopFailure
      return { ok: true, result: { command: "stop", outcome: running ? "stopped" : "idle" } }
    },
    async readPending(botId, itemId) {
      pendingReads.push([botId, itemId])
      return true
    },
    async discardPending(botId, itemId) {
      pendingDiscards.push([botId, itemId])
      return true
    },
    decodeBase64: (data) => new Uint8Array(Buffer.from(data, "base64")),
    now: () => Date.UTC(2026, 10, 26, 14, 0, 0),
    signal: new AbortController().signal,
  })
  return {
    panel,
    origins,
    prompts,
    admitted,
    folders,
    stops,
    pendingReads,
    pendingDiscards,
    asked,
    setBusy: (botId: string, mode: BotDeliveryMode) => {
      busy[botId] = mode
    },
    setRunning: (value: boolean) => {
      running = value
    },
    setStopFailure: (value: BotCommandOutcome | undefined) => {
      stopFailure = value
    },
    setMain: (value: string | undefined) => {
      main = value
    },
    setPreset: (value: PresetAvailability) => {
      preset = value
    },
  }
}

let nextRequest = 0
let nextStop = 0
const send = (
  panel: ReturnType<typeof setup>["panel"],
  caller: { readonly kind: string } | undefined,
  botId: string,
  submission: { readonly text: string; readonly attachments: readonly string[] },
) => panel.send(caller, botId, { requestId: `r-${++nextRequest}`, ...submission })

const stop = (
  panel: ReturnType<typeof setup>["panel"],
  caller: { readonly kind: string } | undefined,
  botId: string,
) => panel.stop(caller, botId, `s-${++nextStop}`)

describe("Main input from the Web UI", () => {
  it("refuses while the bot's VM is being updated and keeps the message unsent", async () => {
    const { panel, prompts, admitted, setPreset } = setup()
    setPreset({ kind: "updating" })
    expect(
      await panel.send(OWNER, "a", { requestId: "r-vm", text: "hello", attachments: [] }),
    ).toEqual({
      sent: false,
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
    const { panel, prompts, admitted, setPreset } = setup()
    const problem = "registration failed: boom"
    setPreset({ kind: "unavailable", problem })
    expect(
      await panel.send(OWNER, "a", { requestId: "r-preset", text: "hello", attachments: [] }),
    ).toEqual({
      sent: false,
      failure: {
        code: "preset-unavailable",
        message: `The bot's Agent preset is not ready: ${problem}`,
        values: { problem },
      },
    })
    expect(prompts).toEqual([])
    expect(admitted).toEqual([])
  })

  it("delivers the owner's text through the Main's input gate, without a channel header", async () => {
    const { panel, prompts, admitted } = setup()
    expect(
      await panel.send(OWNER, "a", {
        requestId: "r-first",
        text: "hello secret",
        attachments: [],
      }),
    ).toEqual({
      sent: true,
      sessionId: "main-a",
      mode: "queue",
    })
    expect(admitted).toEqual(["a"])
    expect(prompts).toEqual([
      {
        botId: "a",
        sessionId: "main-a",
        content: [{ type: "text", text: "hello [withheld]" }],
        mode: "queue",
        requestId: "r-first",
      },
    ])
  })

  it("records a message written in the Web UI as reaching no channel", async () => {
    const { panel, origins } = setup()
    await panel.send(OWNER, "a", { requestId: "r-origin", text: "hello", attachments: [] })
    expect(origins.targetsOf("a", "r-origin")).toEqual(someChannels([]))
  })

  it("steers into the running turn when the bot is set to steer, as channel messages do", async () => {
    const { panel, prompts, setRunning, asked } = setup()
    setRunning(true)
    expect(await send(panel, OWNER, "a", { text: "more", attachments: [] })).toMatchObject({
      mode: "steer",
    })
    expect(prompts[0]?.mode).toBe("steer")
    expect(asked).toEqual(["a"])
  })

  it("queues behind the running turn when the bot is set to queue", async () => {
    const { panel, prompts, setRunning, setBusy } = setup()
    setBusy("a", "queue")
    setRunning(true)
    expect(await send(panel, OWNER, "a", { text: "more", attachments: [] })).toMatchObject({
      mode: "queue",
    })
    expect(prompts[0]?.mode).toBe("queue")
  })

  it("does not read the bot's setting while the Main is idle", async () => {
    const { panel, asked } = setup()
    await send(panel, OWNER, "a", { text: "hi", attachments: [] })
    expect(asked).toEqual([])
  })

  it("saves a staged file in the bot's inbox and passes a staged image as an image", async () => {
    const { panel, prompts, folders } = setup()
    expect(
      panel.stage(OWNER, "a", {
        draft: "d",
        name: "r.pdf",
        mediaType: "application/pdf",
        bytes: 3,
      }),
    ).toEqual({ staged: true, attachmentId: "s1" })
    expect(panel.append(OWNER, "a", "s1", 0, Buffer.from("abc").toString("base64"))).toEqual({
      appended: true,
      received: 3,
      complete: true,
    })
    expect(await send(panel, OWNER, "a", { text: "", attachments: ["s1"] })).toMatchObject({
      sent: true,
    })
    expect(folders).toEqual([`20261126T140000Z-${WEB_INPUT_SOURCE_ID}`])
    expect(prompts[0]?.content).toEqual([
      {
        type: "text",
        text: "Attached files, saved in your workspace:\n- /w/.inbox/20261126T140000Z-web/r.pdf (3 B)",
      },
    ])
    expect(await send(panel, OWNER, "a", { text: "again", attachments: ["s1"] })).toMatchObject({
      sent: false,
      failure: { code: "unknown-attachment" },
    })
  })

  it("passes an image alone as an image part, saved in the bot's inbox too", async () => {
    const { panel, prompts } = setup()
    panel.stage(OWNER, "a", { draft: "d", name: "p.png", mediaType: "image/png", bytes: 2 })
    panel.append(OWNER, "a", "s1", 0, Buffer.from("xy").toString("base64"))
    await send(panel, OWNER, "a", { text: "", attachments: ["s1"] })
    expect(prompts[0]?.content).toEqual([
      { type: "image", mediaType: "image/png", data: "b64:2", name: "p.png" },
      {
        type: "text",
        text: "Attached files, saved in your workspace:\n- /w/.inbox/20261126T140000Z-web/p.png (2 B, image)",
      },
    ])
  })

  it("keeps the staged files when the delivery fails, so the owner can send again", async () => {
    const { panel, setMain } = setup()
    panel.stage(OWNER, "a", { draft: "d", name: "r.txt", bytes: 0 })
    setMain(undefined)
    expect(await send(panel, OWNER, "a", { text: "x", attachments: ["s1"] })).toMatchObject({
      sent: false,
      failure: { code: "no-main-session" },
    })
    setMain("main-a")
    expect(await send(panel, OWNER, "a", { text: "x", attachments: ["s1"] })).toMatchObject({
      sent: true,
    })
  })

  it("takes nothing from a caller who is not the owner, nor for an unknown bot", async () => {
    const { panel, prompts, stops } = setup()
    const guest = { kind: "guest" }
    expect(await send(panel, guest, "a", { text: "x", attachments: [] })).toMatchObject({
      failure: { code: "not-owner" },
    })
    expect(await send(panel, undefined, "a", { text: "x", attachments: [] })).toMatchObject({
      failure: { code: "not-owner" },
    })
    expect(panel.stage(guest, "a", { draft: "d", name: "x", bytes: 1 })).toMatchObject({
      staged: false,
    })
    expect(await send(panel, OWNER, "zz", { text: "x", attachments: [] })).toMatchObject({
      failure: { code: "unknown-bot" },
    })
    expect(await stop(panel, guest, "a")).toMatchObject({ ok: false })
    expect(() => panel.state(guest, "a")).toThrow()
    expect(prompts).toEqual([])
    expect(stops).toEqual([])
  })

  it("stops the running turn through the bot's stop command", async () => {
    const { panel, stops, setRunning } = setup()
    expect(await stop(panel, OWNER, "a")).toEqual({ ok: true, outcome: "idle" })
    setRunning(true)
    expect(await stop(panel, OWNER, "a")).toEqual({ ok: true, outcome: "stopped" })
    expect(stops).toEqual(["a", "a"])
  })

  it("reports the Main, its activity and the limits", () => {
    const { panel, setRunning, setMain } = setup()
    expect(panel.state(OWNER, "a")).toEqual({
      botId: "a",
      mainSessionId: "main-a",
      activity: "idle",
      limits: LIMITS,
    })
    setRunning(true)
    expect(panel.state(OWNER, "a").activity).toBe("running")
    setMain(undefined)
    expect(panel.state(OWNER, "a")).toEqual({ botId: "a", activity: "idle", limits: LIMITS })
  })

  it("delivers one message once when the same request id comes again", async () => {
    const { panel, prompts } = setup()
    const submission = { requestId: "same-send", text: "hello", attachments: [] }
    expect(await panel.send(OWNER, "a", submission)).toMatchObject({ sent: true })
    expect(await panel.send(OWNER, "a", submission)).toMatchObject({ sent: true })
    expect(prompts).toHaveLength(1)
  })

  it("delivers one message once between two callers that arrive together", async () => {
    const { panel, prompts } = setup()
    const submission = { requestId: "at-once", text: "hello", attachments: [] }
    const [first, second] = await Promise.all([
      panel.send(OWNER, "a", submission),
      panel.send(OWNER, "a", submission),
    ])
    expect(first).toMatchObject({ sent: true })
    expect(second).toEqual(first)
    expect(prompts).toHaveLength(1)
  })

  it("does not remember a refused send, so the same request id can send once its file is complete", async () => {
    const { panel, prompts } = setup()
    panel.stage(OWNER, "a", { draft: "d", name: "n.txt", bytes: 3 })
    const submission = { requestId: "retry-send", text: "", attachments: ["s1"] }
    expect(await panel.send(OWNER, "a", submission)).toMatchObject({
      sent: false,
      failure: { code: "incomplete-attachment" },
    })
    expect(panel.append(OWNER, "a", "s1", 0, Buffer.from("abc").toString("base64"))).toMatchObject({
      appended: true,
      complete: true,
    })
    expect(await panel.send(OWNER, "a", submission)).toMatchObject({ sent: true })
    expect(prompts).toHaveLength(1)
  })

  it("stops one turn once when the same request id comes again", async () => {
    const { panel, stops, setRunning } = setup()
    setRunning(true)
    const first = await panel.stop(OWNER, "a", "same-stop")
    const second = await panel.stop(OWNER, "a", "same-stop")
    expect(first).toEqual({ ok: true, outcome: "stopped" })
    expect(second).toEqual(first)
    expect(stops).toEqual(["a"])
  })

  it("does not remember a refused stop, so the same request id can stop once the command works", async () => {
    const { panel, stops, setRunning, setStopFailure } = setup()
    setRunning(true)
    setStopFailure({ ok: false, message: "the turn could not be stopped" })
    expect(await panel.stop(OWNER, "a", "retry-stop")).toMatchObject({
      ok: false,
      failure: { code: "stop-failed" },
    })
    setStopFailure(undefined)
    expect(await panel.stop(OWNER, "a", "retry-stop")).toEqual({
      ok: true,
      outcome: "stopped",
    })
    expect(stops).toEqual(["a", "a"])
  })

  it("returns a stop failure as a code instead of the Host's English message", async () => {
    const { panel, setStopFailure } = setup()
    setStopFailure({ ok: false, message: "The turn could not be stopped: agent/busy" })
    expect(await panel.stop(OWNER, "a", "stop-fails")).toEqual({
      ok: false,
      failure: {
        code: "stop-failed",
        message: "The turn could not be stopped: agent/busy",
        values: {},
      },
    })
  })

  it("reads and discards a waiting message through the Host", async () => {
    const { panel, pendingReads, pendingDiscards } = setup()
    expect(await panel.readPending(OWNER, "a", "m1")).toEqual({ ok: true })
    expect(await panel.discardPending(OWNER, "a", "m2")).toEqual({ ok: true })
    expect(pendingReads).toEqual([["a", "m1"]])
    expect(pendingDiscards).toEqual([["a", "m2"]])
    expect(await panel.readPending({ kind: "guest" }, "a", "m1")).toMatchObject({
      ok: false,
      failure: { code: "not-owner" },
    })
  })
})
