import type {
  BotConnectionProvider,
  BotConnector,
  BotConnectorRun,
  BotOpenedConnection,
  ConnectorConnectionListing,
  McpOAuthDiscovery,
  McpServerCreate,
  McpServerDefinition,
  OAuthConnectionView,
} from "@loutres/dsh-bot-core"
import { mcpProviderIdOf } from "@loutres/dsh-bot-core"
import { afterEach } from "vitest"
import {
  createFakeAuthServer,
  createFakeMcp,
  type FakeAuthServer,
  type FakeMcp,
} from "../../../../../dev/fake-mcp/server.js"
import { connectionsSetup, OWNER } from "../../../../dsh-bot-core/test/connections-support"
import { manualClock } from "../../../../dsh-bot-core/test/connectors-support"
import { createMcpServers, type McpServers } from "../../../src/connector-mcp/host/backend"
import { mcpConnector } from "../../../src/connector-mcp/host/connector"
import { type McpServerRecord, oauthScopesOf } from "../../../src/connector-mcp/host/definition"
import { createMcpLoader } from "../../../src/connector-mcp/host/loader"
import { mcpAccountSender, mcpProvider } from "../../../src/connector-mcp/host/provider"
import { createMcpRegistrar } from "../../../src/connector-mcp/host/registrar"
import type { McpFetch } from "../../../src/connector-mcp/host/sender"
import { createMcpSessions, type McpSessions } from "../../../src/connector-mcp/host/sessions"
import { createMcpStore, type McpStore } from "../../../src/connector-mcp/host/store"
import { memoryTable } from "./setup"

export const ORIGIN = "https://dsh.example"

export const REDIRECT_URI = `${ORIGIN}/bot-core/oauth/callback`

const opened: (FakeMcp | FakeAuthServer)[] = []

afterEach(async () => {
  for (const fake of opened.splice(0)) await fake.close()
})

const throwaway = (): McpSessions => ({
  call: async () => {
    throw new Error("not used in these tests")
  },
  close: async () => {},
})

interface Registration {
  readonly connector: BotConnector<unknown, unknown>
  close(): Promise<void>
}

function fakeBot(register: (provider: BotConnectionProvider) => () => void) {
  const connectors = new Map<string, BotConnector<unknown, unknown>>()
  const titles: string[] = []
  return {
    connectors,
    titles,
    registerConnector(connector: BotConnector<unknown, unknown>) {
      if (connectors.has(connector.id)) throw new Error(`connector "${connector.id}" is registered`)
      titles.push(`connector ${connector.id}`)
      connectors.set(connector.id, connector)
      return () => {
        connectors.delete(connector.id)
      }
    },
    registerConnectionProvider: register,
    async forgetConnector(id: string) {
      if (connectors.has(id)) throw new Error(`connector "${id}" is registered`)
      titles.push(`forget connector ${id}`)
    },
    async forgetConnectionProvider(id: string) {
      titles.push(`forget provider ${id}`)
    },
    connector(id: string) {
      return connectors.get(id)
    },
    connectorIds() {
      return [...connectors.keys()]
    },
  }
}

export type OAuthSetup = Awaited<ReturnType<typeof oauthSetup>>

export async function oauthSetup(
  options: {
    readonly scopes?: readonly string[]
    readonly issuerPath?: string
    readonly expiresIn?: number
    readonly id?: string
  } = {},
) {
  const auth = createFakeAuthServer({
    ...(options.issuerPath === undefined ? {} : { issuerPath: options.issuerPath }),
    ...(options.expiresIn === undefined ? {} : { expiresIn: options.expiresIn }),
  })
  await auth.listen(0)
  opened.push(auth)
  const fake = createFakeMcp({
    oauth: {
      authorizationServer: auth.url,
      scopes: ["read", "write"],
      protectedResource: "path",
    },
  })
  await fake.listen(0)
  opened.push(fake)
  auth.setResource(fake.url)
  const id = options.id ?? "notes"
  const definition: McpServerDefinition = {
    id,
    name: "Notes",
    transport: { kind: "http", url: fake.url },
    auth: { kind: "oauth", scopes: options.scopes ?? [] },
    sessions: "main",
    state: "draft",
    tools: [],
  }
  const create: McpServerCreate = {
    id,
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
  const catalog: BotConnector<unknown, unknown> = mcpConnector(
    {
      ...definition,
      tools: [
        {
          mcpName: "echo",
          name: "echo",
          description: "Say it back",
          inputSchema: { type: "object" },
          permission: "allow",
        },
      ],
    },
    throwaway(),
    definition.auth.kind === "oauth" ? ["read"] : [],
  )
  const connections = connectionsSetup({
    providers: [],
    connectors: [catalog],
    fetch: async (url, init) => fetch(url, init),
  })
  const providerStops = new Map<string, () => void>()
  const bot = fakeBot((provider) => {
    const stop = connections.providers.register(provider)
    providerStops.set(provider.id, stop)
    return () => {
      stop()
      providerStops.delete(provider.id)
    }
  })
  const openConnection = async (connectionId: string): Promise<BotOpenedConnection> => {
    const record = connections.connectionStore.get(connectionId)
    if (record === undefined) throw new Error(`no such account "${connectionId}"`)
    const found = await connections.open(record, new AbortController().signal)
    return { provider: record.provider, connection: found.connection, release: found.release }
  }
  let servers: McpServers
  const sessionsFor = (target: McpServerDefinition): McpSessions =>
    createMcpSessions({
      definition: target,
      account: async (connectionId) => {
        const found = await openConnection(connectionId)
        return {
          sender: mcpAccountSender(target, found.connection.access, hostFetch),
          release: found.release,
        }
      },
      serverSender: () => {
        if (target.transport.kind !== "http") throw new Error("only HTTP here")
        throw new Error("this server always uses an account")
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
      } as Registration
    },
  })
  const loader = createMcpLoader({
    openConnection,
    environment: () => {
      throw new Error("no environment here")
    },
    connections: () => [] as readonly ConnectorConnectionListing[],
    fetch: hostFetch,
    warn,
  })
  servers = createMcpServers({
    store,
    registrar,
    loader,
    connectionClient: (providerId) => connections.clients.view(providerId),
    registerClient: (providerId, origin) =>
      connections.clients.register(
        providerId,
        `${origin}/bot-core/oauth/callback`,
        AbortSignal.timeout(5_000),
      ),
    forgetClient: (providerId) => connections.clients.forget(providerId),
    fetch: hostFetch,
    connectorIds: () => bot.connectorIds(),
    now: clock.now,
    warn,
  })
  await servers.start()

  const created = async () => {
    const view = await servers.create(create)
    return view
  }

  const addAccount = async (label = "Work") => {
    const authorization = await connections.panel.authorize(OWNER, {
      provider: mcpProviderIdOf(id),
      services: [id],
      origin: ORIGIN,
      label,
    })
    const response = await fetch(authorization.url, { redirect: "manual" })
    const location = response.headers.get("location")
    if (location === null) {
      throw new Error(`the authorization endpoint answered ${response.status}`)
    }
    const query = new URL(location).searchParams
    const outcome = await connections.signIn.callback(query)
    if (!outcome.ok) throw new Error(outcome.reason)
    const view = connections.panel
      .snapshot()
      .connections.find((entry) => entry.id === outcome.connection.id)
    if (view === undefined || view.method !== "oauth") throw new Error("no OAuth account")
    return view as OAuthConnectionView
  }

  const loadAndPin = async (connectionId: string) => {
    await servers.loadTools(id, { kind: "account", connectionId })
    return servers.pin(id, { echo: "allow", "write-note": "allow" })
  }

  const call = async (name: string, args: Record<string, unknown>, connectionId: string) => {
    const connector = bot.connector(id)
    if (connector === undefined) throw new Error("the connector is not registered")
    const tool = connector.tools.find((entry) => entry.name === name)
    if (tool === undefined) throw new Error(`no tool "${name}"`)
    const run = {
      subject: { kind: "bot", id: "b1", name: "Bot" },
      settings: {},
      files: { workspace: "/w", readFile: async () => new Uint8Array() },
      signal: new AbortController().signal,
      trigger: { kind: "call" },
      caller: {
        sessionId: "s1",
        images: { admit: async () => ({ ok: false as const, reason: "no images here" }) },
      },
      connection: {
        info: {
          id: connectionId,
          provider: mcpProviderIdOf(id),
          method: "oauth",
          services: [id],
          label: "Work",
          account: { subject: connectionId, displayName: "Work" },
          status: "active",
          createdAt: 1,
          authorizedAt: 1,
        },
        access: {},
      },
    } as unknown as BotConnectorRun
    return tool.execute(args as never, run as never)
  }

  const view = (serverId = id) => {
    const found = servers.snapshot().servers.find((entry) => entry.id === serverId)
    if (found === undefined) throw new Error("no server")
    return found
  }

  const discovery = (): McpOAuthDiscovery => {
    const found = view().oauth
    if (found === undefined) throw new Error("no discovery")
    return found
  }

  return {
    auth,
    fake,
    id,
    definition,
    create,
    table,
    store,
    servers,
    bot,
    log,
    clock,
    connections,
    created,
    addAccount,
    loadAndPin,
    call,
    view,
    discovery,
    catalog,
    providers: () => [...providerStops.keys()],
  }
}
