import type {
  BotConnectionOpener,
  ConnectorConnectionInfo,
  McpServerDefinition,
  SecretBytes,
} from "@loutres/dsh-bot-core"
import { describe, expect, it } from "vitest"
import { createMcpServers } from "../../src/connector-mcp/host/backend"
import { createMcpLoader } from "../../src/connector-mcp/host/loader"
import type { McpRegistrar } from "../../src/connector-mcp/host/registrar"
import { createMcpStore } from "../../src/connector-mcp/host/store"
import { memoryTable, noFetch, serverRecord } from "./support/setup"
import { fakeEnvironment, secretsOf } from "./support/stdio"

const stdioDefinition = (accountEnv: readonly string[]): McpServerDefinition => ({
  id: "demo",
  name: "Demo",
  transport: {
    kind: "stdio",
    command: "node",
    args: ["/srv/server.js"],
    env: { BASE: "1" },
    accountEnv,
    setup: "echo ready",
  },
  auth: { kind: "none" },
  sessions: "bot",
  state: "draft",
  tools: [],
})

const info = (id: string): ConnectorConnectionInfo => ({
  id,
  provider: "mcp-demo",
  method: "secret",
  services: ["demo"],
  label: "work",
  account: { subject: id, displayName: "work" },
  status: "active",
  createdAt: 1,
  authorizedAt: 1,
})

const registrar: McpRegistrar = {
  sync: async () => {},
  forgetProvider: async () => {},
  remove: async () => {},
  dispose: async () => {},
}

async function backendOf(accountEnv: readonly string[]) {
  const machine = fakeEnvironment()
  const secrets: SecretBytes[] = []
  const openConnection: BotConnectionOpener = async (connectionId) => {
    const values = secretsOf({ TOKEN: "t" })
    secrets.push(...Object.values(values))
    return {
      provider: "mcp-demo",
      connection: { info: info(connectionId), access: { kind: "secret", values } },
      release: async () => {
        for (const secret of Object.values(values)) secret.wipe()
      },
    }
  }
  const store = createMcpStore({ records: memoryTable() })
  await store.put(serverRecord(stdioDefinition(accountEnv)))
  const servers = createMcpServers({
    store,
    registrar,
    loader: createMcpLoader({
      openConnection,
      environment: () => machine.environment,
      connections: () => [],
      fetch: noFetch.fetch,
      warn: () => {},
    }),
    connectionClient: () => ({ kind: "configured", secretSet: false, configured: false }),
    registerClient: async () => {
      throw new Error("no OAuth here")
    },
    forgetClient: async () => {},
    fetch: noFetch.fetch,
    connectorIds: () => [],
    now: () => 0,
    warn: () => {},
  })
  const view = () => {
    const found = servers.snapshot().servers.find((entry) => entry.id === "demo")
    if (found === undefined) throw new Error("no server")
    return found
  }
  return { servers, machine, secrets, view }
}

describe("loading the tools of a stdio server through the backend", () => {
  it("loads them over a bot with an account of the server", async () => {
    const { servers, machine, secrets } = await backendOf(["TOKEN"])
    const view = await servers.loadTools("demo", {
      kind: "bot",
      botId: "b1",
      connectionId: "conn-1",
    })
    expect(view.loaded?.map((tool) => tool.mcpName)).toEqual(["echo"])
    expect(machine.commands[0]?.argv).toEqual(["bash", "-lc", "echo ready"])
    expect(machine.spawned[0]?.env).toEqual({ BASE: "1", TOKEN: "t" })
    expect(secrets.every((secret) => secret.spent)).toBe(true)
  })

  it("loads them over a bot when the server has no account environment", async () => {
    const { servers, machine, view } = await backendOf([])
    await servers.loadTools("demo", { kind: "bot", botId: "b1" })
    expect(machine.spawned[0]?.env).toEqual({ BASE: "1" })
    expect(view().loaded?.map((tool) => tool.mcpName)).toEqual(["echo"])
    expect(view().problem).toBeUndefined()
  })

  it("refuses a source with an unknown field or an empty bot", async () => {
    const { servers } = await backendOf(["TOKEN"])
    await expect(
      servers.loadTools("demo", { kind: "bot", botId: "", connectionId: "conn-1" }),
    ).rejects.toThrow(/the source must be/)
    await expect(
      servers.loadTools("demo", { kind: "bot", botId: "b1", connectionId: "" }),
    ).rejects.toThrow(/the source must be/)
    await expect(servers.loadTools("demo", { kind: "bot", botId: "b1", extra: 1 })).rejects.toThrow(
      /the source must be/,
    )
  })
})

describe("what a failed load shows", () => {
  it("turns a refused source into the problem of the server in English and Japanese", async () => {
    const { servers, view } = await backendOf(["TOKEN"])
    await expect(servers.loadTools("demo", { kind: "nowhere" })).rejects.toThrow(
      /the source must be/,
    )
    expect(view().problem).toMatchObject({
      topic: "tools",
      en: expect.stringContaining("the source must be"),
      ja: expect.stringContaining("the source must be"),
    })
  })

  it("turns a failure of the bot into the problem of the server", async () => {
    const { servers, view } = await backendOf(["TOKEN"])
    await expect(servers.loadTools("demo", { kind: "bot", botId: "b1" })).rejects.toThrow(
      /choose an account/,
    )
    expect(view().problem).toMatchObject({ topic: "tools" })
    expect(view().problem?.en).toMatch(/^The tools could not be loaded: .*choose an account/)
    expect(view().problem?.ja).toMatch(/^ツールを読み込めませんでした: /)
  })
})
