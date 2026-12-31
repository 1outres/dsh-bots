import { Context } from "@deepseek-ai/cordis"
import type { Bot } from "@loutres/dsh-bot-core"
import type { AnyConnectorDefinition, ConnectorHub } from "@loutres/dsh-connectors/contract"
import { describe, expect, it } from "vitest"
import {
  createDesktopConnector,
  DESKTOP_MINIMUM_SPEC,
} from "../../src/connector-desktop/host/connector"
import { DesktopControl } from "../../src/connector-desktop/host/control"
import { apply, readDesktopIcon, readVmSources } from "../../src/connector-desktop/index"
import { VAULT_KIT } from "./support"

const SPEC_TOOLS = [
  "screenshot",
  "click",
  "move",
  "drag",
  "mouse_down",
  "mouse_up",
  "scroll",
  "type",
  "key",
  "hold_key",
  "cursor_position",
  "windows",
  "focus_window",
  "clipboard_get",
  "clipboard_set",
  "launch",
  "tree",
  "find",
  "act",
  "text",
  "sheet",
  "request_handoff",
  "type_credential",
]

async function connector(control = new DesktopControl(() => 0)) {
  return createDesktopConnector({
    sources: await readVmSources(),
    control,
    icon: await readDesktopIcon(),
    deadline: (ms) => AbortSignal.timeout(ms),
    vaultKit: VAULT_KIT,
    now: () => 0,
  })
}

describe("the desktop connector", () => {
  it("has the spec's tools, every one allowed and serialized on the display but the handoff", async () => {
    const { tools } = await connector()
    expect(tools.map((tool) => tool.name).sort()).toEqual([...SPEC_TOOLS].sort())
    expect(
      tools
        .filter((tool) => tool.requires?.includes("bot.vault") === true)
        .map((tool) => tool.name),
    ).toEqual(["type_credential"])
    expect(tools.every((tool) => tool.permission.default === "allow")).toBe(true)
    expect(tools.filter((tool) => tool.exclusive !== "display").map((tool) => tool.name)).toEqual([
      "request_handoff",
    ])
  })

  it("requires the bot target and its capabilities, and runs in every session of the bot", async () => {
    const desktop = await connector()
    expect(desktop.id).toBe("desktop")
    expect(desktop.sessions).toEqual({ bot: "bot" })
    expect(desktop.requires).toEqual({
      capabilities: ["bot.environment", "bot.vault"],
      targetKinds: ["bot"],
    })
  })

  it("declares the minimum VM spec the desktop needs below the default VM spec", () => {
    expect(DESKTOP_MINIMUM_SPEC).toEqual({ cpus: 2, memoryMiB: 4096 })
  })

  it("has a Desktop panel with the screen stream, and the control's status", async () => {
    const control = new DesktopControl(() => 1)
    const desktop = await connector(control)
    expect(desktop.panel?.title.en).toBe("Desktop")
    expect(desktop.panel?.icon).toEqual({ kind: "builtin", name: "desktop" })
    expect(desktop.panel?.streams.map((stream) => stream.name)).toEqual(["screen"])
    expect(desktop.status?.read({ kind: "bot", id: "b1" })).toEqual({
      text: expect.objectContaining({ en: expect.stringMatching(/bot is operating/) }),
      tone: "neutral",
    })
    const request = control.request("b1", "log in")
    expect(desktop.status?.read({ kind: "bot", id: "b1" })).toEqual({
      text: expect.objectContaining({ en: expect.stringMatching(/waits for a person/) }),
      tone: "warning",
      request,
    })
    control.take("b1", Symbol("viewer"))
    expect(desktop.status?.read({ kind: "bot", id: "b1" })).toEqual({
      text: expect.objectContaining({ en: expect.stringMatching(/person is operating/) }),
      tone: "busy",
      operatedBy: "person",
      request,
    })
  })

  it("needs logins for a vault tool and keeps no snapshot for it", async () => {
    const { tools } = await connector()
    const vaultTools = tools.filter((tool) => tool.requires?.includes("bot.vault") === true)
    expect(vaultTools.length).toBeGreaterThan(0)
    expect(
      vaultTools.filter((tool) => tool.snapshot !== undefined).map((tool) => tool.name),
    ).toEqual([])
  })

  it("has the configured settings and an image icon", async () => {
    const desktop = await connector()
    const field = desktop.settings?.[0]
    expect(field?.default).toBe("1280x1024")
    expect(field?.kind === "choice" && field.options.map((option) => option.value)).toEqual([
      "1280x1024",
      "1280x800",
    ])
    expect(desktop.icon).toMatchObject({ kind: "image" })
  })

  it("previews every tool from its arguments alone", async () => {
    const { tools } = await connector()
    for (const tool of tools) {
      const preview = tool.preview(
        { text: "こんにちは", keys: ["ctrl+s"], action: "write" } as never,
        undefined,
      )
      expect(preview.title.length).toBeGreaterThan(0)
    }
  })

  it("tells the model to read the tree before taking a screenshot", async () => {
    const { tools } = await connector()
    const description = (name: string) =>
      tools.find((tool) => tool.name === name)?.description ?? ""
    expect(description("tree")).toMatch(/before any screenshot/)
    expect(description("screenshot")).toMatch(/Prefer desktop_tree/)
  })
})

describe("the desktop row", () => {
  function mount(contract = "0.3.0") {
    const ctx = new Context()
    const registered: AnyConnectorDefinition[] = []
    const traffic: unknown[] = []
    const minimums: { readonly id: string; readonly minimum: unknown }[] = []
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

  it("registers the connector with connectorHub and its minimum VM spec", async () => {
    const row = mount()
    await apply(row.ctx)
    expect(row.registered.map((definition) => definition.id)).toEqual(["desktop"])
    expect(row.traffic).toEqual([{ id: "desktop", from: "environment" }])
    expect(row.minimums).toEqual([{ id: "desktop", minimum: { cpus: 2, memoryMiB: 4096 } }])
  })

  it("refuses a connectorHub of another contract and registers nothing", async () => {
    const row = mount("0.1.0")
    await expect(apply(row.ctx)).rejects.toThrow(/^connector-hub の契約 0\.1\.0/)
    expect(row.registered).toEqual([])
    expect(row.minimums).toEqual([])
  })
})
