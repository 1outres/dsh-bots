import { Context } from "@deepseek-ai/cordis"
import type { Bot } from "@loutres/dsh-bot-core"
import type { AnyConnectorDefinition, ConnectorHub } from "@loutres/dsh-connectors/contract"
import { describe, expect, it } from "vitest"
import {
  ANDROID_MINIMUM_SPEC,
  createAndroidConnector,
} from "../../src/connector-android/host/connector"
import { apply, readAndroidIcon, readAndroidSources } from "../../src/connector-android/index"
import { androidControl, VAULT_KIT } from "./support"

const TOOLS = [
  "clipboard_get",
  "clipboard_set",
  "find",
  "install",
  "key",
  "launch",
  "request_handoff",
  "screenshot",
  "status",
  "swipe",
  "tap",
  "tree",
  "type",
]

const connector = async () =>
  createAndroidConnector({
    sources: await readAndroidSources(),
    icon: await readAndroidIcon(),
    deadline: (ms) => AbortSignal.timeout(ms),
    vaultKit: VAULT_KIT,
    clock: { now: () => 0, later: () => () => {} },
    control: androidControl(),
  })

describe("the android connector", () => {
  it("has its tools, every one allowed and all but status and the handoff one at a time", async () => {
    const { tools } = await connector()
    expect(tools.map((tool) => tool.name).sort()).toEqual(TOOLS)
    expect(tools.every((tool) => tool.permission.default === "allow")).toBe(true)
    const free = tools.filter((tool) => tool.exclusive !== "screen").map((tool) => tool.name)
    expect(free.sort()).toEqual(["request_handoff", "status"])
    for (const tool of tools) {
      const preview = tool.preview({ text: "x", keys: ["back"] } as never, undefined)
      expect(preview.title.length).toBeGreaterThan(0)
    }
  })

  it("works in every session of a bot, with the bot's VM and no other connector", async () => {
    const android = await connector()
    expect(android.id).toBe("android")
    expect(android.sessions).toEqual({ bot: "bot" })
    expect(android.requires).toEqual({ capabilities: ["bot.environment"], targetKinds: ["bot"] })
  })

  it("shows its screen in a panel, and who operates it", async () => {
    const { panel } = await connector()
    expect(panel).toMatchObject({ presentation: "popover", title: { en: "Android" } })
    expect(panel?.streams.map((stream) => stream.name)).toEqual(["screen"])
    expect(panel?.streams[0]?.parse({ type: "take" })).toEqual({ type: "take" })
    const { status } = await connector()
    expect(status?.read({ kind: "bot", id: "b1" })).toMatchObject({ tone: "neutral" })
  })

  it("leaves the SDK license to the owner: off by default, and never the bot's to change", async () => {
    expect((await connector()).settings).toEqual([
      expect.objectContaining({
        key: "accept_sdk_license",
        kind: "toggle",
        default: false,
        agent: expect.objectContaining({ change: "never" }),
      }),
    ])
  })
})

describe("the android row", () => {
  function mount(contract = "0.3.0") {
    const ctx = new Context()
    const registered: AnyConnectorDefinition[] = []
    const traffic: unknown[] = []
    const minimums: unknown[] = []
    ctx.provide("bot", {
      vaultKit: () => VAULT_KIT,
      registerConnectorTraffic: (id: string, from: string) => {
        traffic.push({ id, from })
        return () => {}
      },
      registerConnectorMinimum: (id: string, minimum: unknown) => {
        minimums.push({ id, minimum })
        return () => {}
      },
    } as unknown as Bot)
    ctx.provide("connectorHub", {
      contract,
      registerConnector: (definition: AnyConnectorDefinition) => {
        registered.push(definition)
        return () => {}
      },
    } as unknown as ConnectorHub)
    return { ctx, registered, minimums, traffic }
  }

  it("registers the connector and its minimum VM spec", async () => {
    const row = mount()
    await apply(row.ctx)
    expect(row.registered.map((definition) => definition.id)).toEqual(["android"])
    expect(row.traffic).toEqual([{ id: "android", from: "environment" }])
    expect(row.minimums).toEqual([{ id: "android", minimum: ANDROID_MINIMUM_SPEC }])
    expect(ANDROID_MINIMUM_SPEC).toEqual({ cpus: 4, memoryMiB: 8192, diskGiB: 32 })
  })

  it("refuses a connectorHub of another contract and registers nothing", async () => {
    const row = mount("0.1.0")
    await expect(apply(row.ctx)).rejects.toThrow(/^connector-hub の契約 0\.1\.0/)
    expect(row.registered).toEqual([])
  })
})
