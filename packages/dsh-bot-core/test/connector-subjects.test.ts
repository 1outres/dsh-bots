import { describe, expect, it } from "vitest"
import { defineConnectorTool } from "../src/connector-contract"
import type { BotConnector } from "../src/contract"
import { createConnectorCatalog } from "../src/host/connectors/catalog"
import { descriptorOf } from "../src/host/connectors/panel"

const read = defineConnectorTool({
  name: "read",
  description: "Read a page.",
  parameters: {},
  permission: "allow",
  preview: () => ({ title: "Read?", fields: [] }),
  async execute() {
    return {}
  },
})

const save = defineConnectorTool({
  name: "save",
  description: "Save a file.",
  parameters: {},
  permission: "allow",
  files: "write",
  preview: () => ({ title: "Save?", fields: [] }),
  async execute() {
    return {}
  },
})

const wiki = (extra: object = {}): BotConnector<unknown, unknown> =>
  ({
    id: "wiki",
    name: "Wiki",
    sessions: "main",
    subjects: ["bot", "workspace"],
    connections: { kind: "credential", provider: "wiki" },
    tools: [read, save],
    ...extra,
  }) as BotConnector<unknown, unknown>

const register = (connector: BotConnector<unknown, unknown>) =>
  createConnectorCatalog().register(connector)

describe("connector subjects", () => {
  it("takes a connector that names its subjects", () => {
    expect(() => register(wiki())).not.toThrow()
    expect(() => register(wiki({ subjects: ["bot"], connections: undefined }))).not.toThrow()
    expect(() => register(wiki({ subjects: ["workspace"] }))).not.toThrow()
  })

  it("refuses subjects that are missing, empty, unknown or named twice", () => {
    expect(() => register(wiki({ subjects: undefined }))).toThrow(
      'bot-core: connector "wiki" has no subjects: list "bot", "workspace" or both',
    )
    expect(() => register(wiki({ subjects: [] }))).toThrow(
      'bot-core: connector "wiki" has no subjects: list "bot", "workspace" or both',
    )
    expect(() => register(wiki({ subjects: "bot" }))).toThrow(
      'bot-core: connector "wiki" has no subjects: list "bot", "workspace" or both',
    )
    expect(() => register(wiki({ subjects: ["bot", "team"] }))).toThrow(
      'bot-core: connector "wiki" has the subject "team", which is not "bot" or "workspace"',
    )
    expect(() => register(wiki({ subjects: ["bot", "bot"] }))).toThrow(
      'bot-core: connector "wiki" names the subject "bot" twice',
    )
  })

  it("refuses a Workspace connector without accounts or with what only a bot has", () => {
    expect(() => register(wiki({ connections: undefined }))).toThrow(
      'bot-core: connector "wiki" is for Workspaces but has no connections (a Workspace uses accounts)',
    )
    for (const [key, value] of [
      ["preparation", { prepare: async () => {} }],
      ["attachment", { open: async () => ({ value: 1, dispose: async () => {} }) }],
      ["minimumSpec", { memoryMiB: 1024 }],
      ["requires", ["desk"]],
      ["creationOption", "workstation"],
    ] as const) {
      expect(() => register(wiki({ [key]: value }))).toThrow(
        `bot-core: connector "wiki" is for Workspaces but has ${key}, which only a bot has`,
      )
    }
  })

  it("refuses a Workspace connector whose tool fills logins", () => {
    const fill = { ...read, name: "fill", vault: true as const }
    expect(() => register(wiki({ tools: [fill] }))).toThrow(
      'bot-core: connector "wiki": tool "fill" fills logins (vault), which only a bot has, so the connector cannot be for Workspaces',
    )
    expect(() => register(wiki({ subjects: ["bot"], tools: [fill] }))).not.toThrow()
  })

  it("refuses a tool whose files is not write", () => {
    expect(() => register(wiki({ tools: [{ ...save, files: "read" }] }))).toThrow(
      'bot-core: connector "wiki": tool 1 has files "read", which is not "write"',
    )
  })

  it("refuses a tool permission that is not a known one or a bot and workspace pair", () => {
    const withPermission = (permission: unknown) =>
      register(wiki({ tools: [{ ...read, permission }] }))
    expect(() => withPermission("sometimes")).toThrow(
      'bot-core: connector "wiki": tool 1 has permission "sometimes", not one of allow, ask, disallow or an object with bot and workspace',
    )
    expect(() => withPermission({ bot: "allow" })).toThrow(
      'bot-core: connector "wiki": tool 1 has no permission for workspace',
    )
    expect(() => withPermission({ bot: "allow", workspace: "sometimes" })).toThrow(
      'bot-core: connector "wiki": tool 1 has permission workspace "sometimes", not one of allow, ask, disallow',
    )
    expect(() => withPermission({ bot: "allow", workspace: "ask", team: "allow" })).toThrow(
      'bot-core: connector "wiki": tool 1 has permission with "team", which is not bot or workspace',
    )
    expect(() => withPermission(7)).toThrow(/has permission 7/)
    expect(() => withPermission({ bot: "allow", workspace: "ask" })).not.toThrow()
  })

  it("shows the subjects and the tools that write files in the descriptor", () => {
    const descriptor = descriptorOf(wiki(), "bot")
    expect(descriptor.subjects).toEqual(["bot", "workspace"])
    expect(descriptor.tools.map((tool) => [tool.name, tool.files])).toEqual([
      ["read", undefined],
      ["save", "write"],
    ])
  })

  it("shows a tool's own default permission for the subject that reads the descriptor", () => {
    const mixed = wiki({ tools: [{ ...read, permission: { bot: "allow", workspace: "ask" } }] })
    expect(descriptorOf(mixed, "bot").tools[0]?.permission).toBe("allow")
    expect(descriptorOf(mixed, "workspace").tools[0]?.permission).toBe("ask")
  })
})
