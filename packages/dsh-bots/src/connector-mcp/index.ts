import type { Context } from "@deepseek-ai/cordis"
import {
  type BotConnector,
  type BotTable,
  botOf,
  type McpServerDefinition,
  mcpProviderIdOf,
} from "@loutres/dsh-bot-core"
import type { McpTool } from "@loutres/dsh-bot-core/mcp"
import { createMcpServers, type McpServers } from "./host/backend"
import { mcpConnector, mcpStdioConnector } from "./host/connector"
import { MCP_DOMAIN, type McpServerRecord, oauthScopesOf } from "./host/definition"
import { createMcpLoader } from "./host/loader"
import { mcpAccountSender, mcpProvider } from "./host/provider"
import { createMcpRegistrar } from "./host/registrar"
import { fetchSender, type McpFetch } from "./host/sender"
import { createMcpSessions, type McpSessions } from "./host/sessions"
import { createMcpStore } from "./host/store"

export const name = "bot-connector-mcp"

export const inject = ["bot", "storageDomain"]

interface McpDomain {
  table(name: "servers"): BotTable<McpServerRecord>
  close(): Promise<void>
}

interface HostServices {
  storageDomain: {
    open(spec: typeof MCP_DOMAIN): Promise<McpDomain>
  }
}

export async function apply(ctx: Context): Promise<void> {
  const services = ctx as unknown as HostServices
  const bot = botOf(ctx)
  const warn = (message: string) => ctx.logger.warn(message)
  const hostFetch: McpFetch = (url, init) => fetch(url, init)
  const domain = await services.storageDomain.open(MCP_DOMAIN)
  const store = createMcpStore({ records: domain.table("servers") })
  ctx.effect(
    () => async () => {
      await store.close()
      await domain.close()
    },
    "bot-connector-mcp: storage",
  )
  const later = (ms: number, work: () => void) => {
    const timer = setTimeout(work, ms)
    return () => clearTimeout(timer)
  }
  let servers: McpServers
  const sessionsFor = (definition: McpServerDefinition): McpSessions =>
    createMcpSessions({
      definition,
      account: async (connectionId) => {
        const opened = await bot.openConnection(connectionId)
        if (opened.provider !== mcpProviderIdOf(definition.id)) {
          await opened.release()
          throw new Error(`that account is not an account of "${definition.name}"`)
        }
        return {
          sender: mcpAccountSender(definition, opened.connection.access, hostFetch),
          release: opened.release,
        }
      },
      serverSender: () => {
        if (definition.transport.kind !== "http") {
          throw new Error("only an HTTP MCP server starts a session on the Host")
        }
        return fetchSender(hostFetch, definition.transport.url)
      },
      onToolsChanged: (tools) => servers.toolsChanged(definition.id, tools),
      later,
      warn,
    })
  const registrar = createMcpRegistrar({
    bot,
    provider: (record) => mcpProvider(record, { fetch: hostFetch }),
    build: (record) => {
      const { definition } = record
      if (definition.transport.kind === "stdio") {
        return {
          connector: mcpStdioConnector(definition, {
            definition,
            onToolsChanged: (tools: readonly McpTool[]) =>
              servers.toolsChanged(definition.id, tools),
            warn,
            deadline: (ms) => AbortSignal.timeout(ms),
            openConnection: (connectionId) => bot.openConnection(connectionId),
            connections: (botId, connectorId) =>
              bot.connectorConnections(botId, connectorId, mcpProviderIdOf(connectorId)),
          }),
          close: async () => {},
        } as unknown as { connector: BotConnector<unknown, unknown>; close: () => Promise<void> }
      }
      const sessions = sessionsFor(definition)
      return {
        connector: mcpConnector(
          definition,
          sessions,
          oauthScopesOf(record),
        ) as unknown as BotConnector<unknown, unknown>,
        close: () => sessions.close(),
      }
    },
  })
  const loader = createMcpLoader({
    openConnection: (connectionId) => bot.openConnection(connectionId),
    environment: (botId) => bot.connectorEnvironment(botId),
    connections: (botId, connectorId) =>
      bot.connectorConnections(botId, connectorId, mcpProviderIdOf(connectorId)),
    fetch: hostFetch,
    warn,
  })
  servers = createMcpServers({
    store,
    registrar,
    loader,
    connectionClient: (providerId) => bot.connectionClient(providerId),
    registerClient: (providerId, origin) => bot.registerConnectionClient(providerId, origin),
    forgetClient: (providerId) => bot.forgetConnectionClient(providerId),
    fetch: hostFetch,
    connectorIds: () => bot.connectors().map((connector) => connector.id),
    now: () => Date.now(),
    warn,
  })
  ctx.effect(() => bot.registerMcpServers(servers), "bot-connector-mcp: MCP servers")
  ctx.effect(() => () => servers.dispose(), "bot-connector-mcp: registrations")
  await servers.start()
}
