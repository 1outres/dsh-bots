import type {
  BotConnectionOpener,
  BotConnectorEnvironment,
  ConnectorConnectionListing,
  McpServerDefinition,
  McpToolLoadSource,
} from "@loutres/dsh-bot-core"
import { mcpProviderIdOf } from "@loutres/dsh-bot-core"
import {
  createHttpTransport,
  type McpHttpSender,
  type McpTool,
  openMcpSession,
} from "@loutres/dsh-bot-core/mcp"
import { McpAccountError } from "./failures"
import { mcpAccountSender, mcpSecretAccessOf } from "./provider"
import {
  CALL_TIMEOUT_MS,
  LIST_TIMEOUT_MS,
  MAX_RESPONSE_BYTES,
  MCP_CLIENT_INFO,
  type McpFetch,
  START_TIMEOUT_MS,
} from "./sender"
import { runSetup, type SecretValues, startStdioServer } from "./stdio"

export interface McpLoaderDeps {
  readonly openConnection: BotConnectionOpener
  readonly environment: (botId: string) => BotConnectorEnvironment
  readonly connections: (
    botId: string,
    connectorId: string,
  ) => readonly ConnectorConnectionListing[]
  readonly fetch: McpFetch
  readonly warn: (message: string) => void
}

export interface McpLoader {
  list(definition: McpServerDefinition, source: McpToolLoadSource): Promise<readonly McpTool[]>
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

async function listWith(sender: McpHttpSender, deps: McpLoaderDeps): Promise<readonly McpTool[]> {
  const controller = new AbortController()
  const session = await openMcpSession({
    transport: createHttpTransport({
      sender,
      maxResponseBytes: MAX_RESPONSE_BYTES,
      timeoutMs: CALL_TIMEOUT_MS,
    }),
    deadline: (ms) => AbortSignal.timeout(ms),
    clientInfo: MCP_CLIENT_INFO,
    timeouts: { start: START_TIMEOUT_MS, list: LIST_TIMEOUT_MS },
    signal: controller.signal,
  })
  try {
    return await session.listTools(controller.signal)
  } finally {
    controller.abort()
    await session.close().catch((error: unknown) => {
      deps.warn(`bot-connector-mcp: could not close the MCP session: ${messageOf(error)}`)
    })
  }
}

async function loadOverBot(
  definition: McpServerDefinition,
  source: Extract<McpToolLoadSource, { kind: "bot" }>,
  deps: McpLoaderDeps,
): Promise<readonly McpTool[]> {
  const transport = definition.transport
  if (transport.kind !== "stdio") throw new Error("this MCP server does not run in a bot")
  const needsAccount = transport.accountEnv.length > 0
  if (needsAccount && source.connectionId === undefined) {
    throw new Error("choose an account of the bot before you load the tools of this server")
  }
  if (!needsAccount && source.connectionId !== undefined) {
    throw new Error("this MCP server has no account to choose")
  }
  const environment = deps.environment(source.botId)
  let values: SecretValues = {}
  let release: (() => Promise<void>) | undefined
  if (source.connectionId !== undefined) {
    if (definition.state !== "draft") {
      const mine = deps.connections(source.botId, definition.id)
      if (!mine.some((entry) => entry.connectionId === source.connectionId)) {
        throw new Error("that account is not assigned to this bot")
      }
    }
    const opened = await deps.openConnection(source.connectionId).catch((error: unknown) => {
      throw new McpAccountError(messageOf(error))
    })
    if (
      opened.provider !== mcpProviderIdOf(definition.id) ||
      !opened.connection.info.services.includes(definition.id)
    ) {
      await opened.release()
      throw new Error(`that account is not an account of "${definition.name}"`)
    }
    release = opened.release
    try {
      values = mcpSecretAccessOf(opened.connection.access).values
    } catch (error) {
      await opened.release()
      throw error
    }
  }
  try {
    if (transport.setup !== undefined) {
      await runSetup(
        environment,
        definition.name,
        transport.setup,
        AbortSignal.timeout(15 * 60_000),
      )
    }
    const server = await startStdioServer(
      environment,
      transport,
      definition.name,
      values,
      AbortSignal.timeout(15 * 60_000),
      { deadline: (ms) => AbortSignal.timeout(ms) },
    )
    try {
      return await server.listTools(AbortSignal.timeout(LIST_TIMEOUT_MS))
    } finally {
      await server.close()
    }
  } finally {
    await release?.()
  }
}

export function createMcpLoader(deps: McpLoaderDeps): McpLoader {
  return {
    async list(definition, source) {
      if (definition.transport.kind === "stdio") {
        if (source.kind !== "bot") {
          throw new Error("a stdio MCP server runs in a bot; choose one of its bots")
        }
        return loadOverBot(definition, source, deps)
      }
      if (definition.auth.kind === "none") {
        if (source.kind !== "host") {
          throw new Error("this MCP server needs no account, so its tools are read on the Host")
        }
        return listWith(mcpAccountSender(definition, undefined, deps.fetch), deps)
      }
      if (source.kind !== "account") throw new Error("choose an account before loading the tools")
      const opened = await deps.openConnection(source.connectionId).catch((error: unknown) => {
        throw new McpAccountError(messageOf(error))
      })
      if (opened.provider !== mcpProviderIdOf(definition.id)) {
        throw new Error(`that account is not an account of "${definition.name}"`)
      }
      try {
        return await listWith(
          mcpAccountSender(definition, opened.connection.access, deps.fetch),
          deps,
        )
      } finally {
        await opened.release()
      }
    },
  }
}
