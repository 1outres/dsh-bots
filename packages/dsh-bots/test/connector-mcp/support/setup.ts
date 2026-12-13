import type {
  BotConnectionProvider,
  BotConnector,
  BotConnectorRun,
  BotOpenedConnection,
  BotTable,
  McpOAuthDiscovery,
  McpServerCreate,
  McpServerDefinition,
  RegisteredConnector,
} from "@loutres/dsh-bot-core"
import { botSubject, mcpProviderIdOf } from "@loutres/dsh-bot-core"
import { afterEach } from "vitest"
import { createFakeMcp, type FakeMcp } from "../../../../../dev/fake-mcp/server.js"
import { connectionsSetup, OWNER } from "../../../../dsh-bot-core/test/connections-support"
import { manualClock, settle } from "../../../../dsh-bot-core/test/connectors-support"
import { connectedView } from "../../../../dsh-bot-core/test/credential-support"
import { createMcpServers, type McpServers } from "../../../src/connector-mcp/host/backend"
import { mcpConnector } from "../../../src/connector-mcp/host/connector"
import { type McpServerRecord, oauthScopesOf } from "../../../src/connector-mcp/host/definition"
import { createMcpLoader } from "../../../src/connector-mcp/host/loader"
import { mcpHttpAccessOf, mcpProvider } from "../../../src/connector-mcp/host/provider"
import { createMcpRegistrar } from "../../../src/connector-mcp/host/registrar"
import { fetchSender, type McpFetch } from "../../../src/connector-mcp/host/sender"
import { createMcpSessions, type McpSessions } from "../../../src/connector-mcp/host/sessions"
import { createMcpStore, type McpStore } from "../../../src/connector-mcp/host/store"

export const TOKEN = "secret-token-value"

export const ECHO = {
  name: "echo",
  description: "Say the same words back",
  inputSchema: {
    type: "object",
    properties: { text: { type: "string" } },
    required: ["text"],
  },
  annotations: { readOnlyHint: true },
}

export const NOTE = {
  name: "write-note",
  description: "Write a note",
  inputSchema: {
    type: "object",
    properties: { text: { type: "string" } },
    required: ["text"],
  },
  annotations: { readOnlyHint: false },
}

export const BROKEN = {
  name: "broken",
  description: "Cannot be converted",
  inputSchema: { type: "object", properties: { a: { type: "object", unknown: 1 } } },
}

export const TOOLS = [ECHO, NOTE, BROKEN]

const opened: FakeMcp[] = []

afterEach(async () => {
  for (const fake of opened.splice(0)) await fake.close()
})

export const noFetch = {
  fetch: async () => {
    throw new Error("no fetch here")
  },
} as const

export const serverRecord = (
  definition: McpServerDefinition,
  oauth?: McpOAuthDiscovery,
): McpServerRecord => ({
  definition,
  ...(oauth === undefined ? {} : { oauth }),
  carried: [],
  updatedAt: 0,
})

export function memoryTable<V>(): BotTable<V> {
  const values = new Map<string, V>()
  return {
    get: (key) => values.get(key),
    entries: () => values.entries(),
    async put(key, value) {
      values.set(key, value)
    },
    async delete(key) {
      values.delete(key)
    },
  }
}

export interface FakeBot {
  registerConnector(connector: BotConnector<unknown, unknown>): () => void
  registerConnectionProvider(provider: BotConnectionProvider): () => void
  forgetConnector(id: string): Promise<void>
  forgetConnectionProvider(id: string): Promise<void>
  connector(id: string): RegisteredConnector | undefined
  provider(id: string): BotConnectionProvider | undefined
  connectorIds(): readonly string[]
  readonly forgotten: string[]
  readonly registrations: string[]
}

function fakeBot(
  removeProvider?: (id: string) => Promise<void>,
  refuseConnector?: string,
): FakeBot {
  const connectors = new Map<string, BotConnector<unknown, unknown>>()
  const providers = new Map<string, BotConnectionProvider>()
  const forgotten: string[] = []
  const registrations: string[] = []
  return {
    forgotten,
    registrations,
    registerConnector(connector) {
      if (connector.id === refuseConnector) {
        throw new Error(`connector "${connector.id}" is registered`)
      }
      if (connectors.has(connector.id)) throw new Error(`connector "${connector.id}" is registered`)
      registrations.push(`connector ${connector.id} ${JSON.stringify(connector.name)}`)
      connectors.set(connector.id, connector)
      return () => {
        connectors.delete(connector.id)
      }
    },
    registerConnectionProvider(provider) {
      if (providers.has(provider.id)) throw new Error(`provider "${provider.id}" is registered`)
      registrations.push(`provider ${provider.id}`)
      providers.set(provider.id, provider)
      return () => {
        providers.delete(provider.id)
      }
    },
    async forgetConnector(id) {
      if (connectors.has(id)) throw new Error(`connector "${id}" is registered`)
      forgotten.push(`connector ${id}`)
    },
    async forgetConnectionProvider(id) {
      if (providers.has(id)) throw new Error(`provider "${id}" is registered`)
      forgotten.push(`provider ${id}`)
      if (removeProvider !== undefined) await removeProvider(id)
    },
    connector: (id) => connectors.get(id) as RegisteredConnector | undefined,
    provider: (id) => providers.get(id),
    connectorIds: () => [...connectors.keys()],
  }
}

const throwaway = (): McpSessions => ({
  call: async () => {
    throw new Error("not used in these tests")
  },
  close: async () => {},
})

const catalogDefinition = (definition: McpServerDefinition) => ({
  ...definition,
  tools: [
    {
      mcpName: "echo",
      name: "echo",
      description: "Say it back",
      inputSchema: { type: "object" as const },
      permission: "allow" as const,
    },
  ],
})

export type McpSetup = Awaited<ReturnType<typeof mcpSetup>>

export async function mcpSetup(
  options: {
    readonly auth?: "none" | "header"
    readonly reply?: "json" | "sse"
    readonly tools?: readonly (typeof TOOLS)[number][]
    readonly id?: string
    readonly name?: string
    readonly refuseConnector?: boolean
  } = {},
) {
  const header = (options.auth ?? "header") === "header"
  const fake = createFakeMcp({
    reply: options.reply ?? "json",
    ...(header ? { token: TOKEN } : {}),
  })
  await fake.listen(0)
  opened.push(fake)
  const id = options.id ?? "notes"
  const definition: McpServerDefinition = {
    id,
    name: options.name ?? "Notes",
    transport: { kind: "http", url: fake.url },
    auth: header ? { kind: "header", header: { kind: "bearer" } } : { kind: "none" },
    sessions: "main",
    state: "draft",
    tools: [],
  }
  const create: McpServerCreate = {
    id: definition.id,
    name: definition.name,
    transport: definition.transport,
    auth: definition.auth,
    sessions: definition.sessions,
  }
  const table = memoryTable<McpServerRecord>()
  const store: McpStore = createMcpStore({ records: table })
  const clock = manualClock()
  const log: string[] = []
  const warn = (message: string) => log.push(`warn ${message}`)
  const hostFetch: McpFetch = (url, init) => fetch(url, init)
  const connections = header
    ? connectionsSetup({
        providers: [
          mcpProvider(serverRecord(definition), { fetch: hostFetch }) as BotConnectionProvider,
        ],
        connectors: [
          mcpConnector(catalogDefinition(definition), throwaway(), []) as BotConnector<
            unknown,
            unknown
          >,
        ],
        fetch: async () => {
          throw new Error("no OAuth here")
        },
      })
    : undefined
  const bot = fakeBot(
    connections === undefined ? undefined : (providerId) => connections.forget(providerId),
    options.refuseConnector === true ? definition.id : undefined,
  )
  let connectionId: string | undefined
  if (connections !== undefined) {
    const view = connectedView(
      await connections.panel.connectCredential(OWNER, {
        provider: mcpProviderIdOf(definition.id),
        services: [definition.id],
        values: { token: TOKEN },
        label: "work",
        subject: botSubject("b1"),
      }),
    )
    connectionId = view.id
  }
  const openConnection = async (id: string): Promise<BotOpenedConnection> => {
    if (connections === undefined) throw new Error("this server has no accounts")
    const record = connections.connectionStore.get(id)
    if (record === undefined) throw new Error(`no such account "${id}"`)
    const openedConnection = await connections.open(record, new AbortController().signal)
    return {
      provider: record.provider,
      connection: openedConnection.connection,
      release: openedConnection.release,
    }
  }
  let servers: McpServers
  const sessionsFor = (target: McpServerDefinition): McpSessions =>
    createMcpSessions({
      definition: target,
      account: async (id) => {
        const opened = await openConnection(id)
        return {
          sender: mcpHttpAccessOf(opened.connection.access).sender,
          release: opened.release,
        }
      },
      serverSender: () => {
        if (target.transport.kind !== "http") throw new Error("only HTTP here")
        return fetchSender(hostFetch, target.transport.url)
      },
      onToolsChanged: (tools) => servers.toolsChanged(target.id, tools),
      later: clock.later,
      warn,
    })
  const registrar = createMcpRegistrar({
    bot,
    provider: (record) => mcpProvider(record, { fetch: hostFetch }),
    build: (record) => {
      const sessions = sessionsFor(record.definition)
      return {
        connector: mcpConnector(record.definition, sessions, oauthScopesOf(record)),
        close: () => sessions.close(),
      }
    },
  })
  const loader = createMcpLoader({
    openConnection,
    environment: () => {
      throw new Error("no environment here")
    },
    connections: () => [],
    fetch: hostFetch,
    warn,
  })
  servers = createMcpServers({
    store,
    registrar,
    loader,
    connectionClient: (providerId) =>
      connections === undefined
        ? { kind: "configured", secretSet: false, configured: false }
        : connections.clients.view(providerId),
    registerClient: async (providerId, origin) => {
      if (connections === undefined) throw new Error("this server has no accounts")
      return connections.clients.register(
        providerId,
        `${origin}/bot-core/oauth/callback`,
        AbortSignal.timeout(5_000),
      )
    },
    forgetClient: async () => {},
    fetch: hostFetch,
    connectorIds: () => bot.connectorIds(),
    now: clock.now,
    warn,
  })
  await servers.start()
  if (options.tools !== undefined) fake.setTools(options.tools)

  const loadSource = () =>
    connectionId === undefined
      ? ({ kind: "host" } as const)
      : ({ kind: "account", connectionId } as const)

  const load = async (serverId = id) => servers.loadTools(serverId, loadSource())

  const toolOf = (name: string) => {
    const connector = bot.connector(id)
    if (connector === undefined) throw new Error("the connector is not registered")
    const tool = connector.tools.find((entry) => entry.name === name)
    if (tool === undefined) throw new Error(`no tool "${name}"`)
    return tool
  }

  const runAt = (signal = new AbortController().signal): BotConnectorRun =>
    ({
      subject: { kind: "bot", id: "b1", name: "Bot" },
      settings: {},
      files: { workspace: "/w", readFile: async () => new Uint8Array() },
      signal,
      trigger: { kind: "call" },
      caller: {
        sessionId: "s1",
        images: { admit: async () => ({ ok: false as const, reason: "no images here" }) },
      },
      ...(connectionId === undefined
        ? {}
        : {
            connection: {
              info: {
                id: connectionId,
                provider: mcpProviderIdOf(id),
                method: "credential",
                services: [id],
                label: "work",
                account: { subject: connectionId, displayName: "work" },
                status: "active",
                createdAt: 1,
                authorizedAt: 1,
              },
              access: {},
            },
          }),
    }) as BotConnectorRun

  const call = async (name: string, args: Record<string, unknown>) =>
    toolOf(name).execute(args as never, runAt() as never)

  const waitFor = async (check: () => boolean, what: string) => {
    for (let attempt = 0; attempt < 300; attempt += 1) {
      if (check()) return
      await settle()
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
    throw new Error(`timed out waiting for ${what}`)
  }

  const view = (serverId = id) => {
    const snapshot = servers.snapshot()
    const found = snapshot.servers.find((entry) => entry.id === serverId)
    if (found === undefined) throw new Error("no server")
    return found
  }

  return {
    fake,
    definition,
    create,
    store,
    servers,
    bot,
    log,
    clock,
    connections,
    connectionId,
    load,
    loadSource,
    toolOf,
    runAt,
    call,
    waitFor,
    view,
  }
}
