import type {
  BotConnectionOpener,
  BotConnectorBotContext,
  BotConnectorPreparation,
  ConnectorConnectionListing,
  McpServerDefinition,
} from "@1outres/dsh-bot-core"
import { mcpProviderIdOf } from "@1outres/dsh-bot-core"
import type { McpClientDeps, McpTool } from "@1outres/dsh-bot-core/mcp"
import { mcpSecretAccessOf } from "./provider"
import { runSetup, type SecretValues, type StdioTransport, startStdioServer } from "./stdio"
import { CHANGED_TOOLS_TEXT } from "./texts"
import { toolsMatch } from "./tools"

export interface McpPreparationDeps extends McpClientDeps {
  readonly definition: McpServerDefinition
  readonly openConnection: BotConnectionOpener
  readonly connections: (
    botId: string,
    connectorId: string,
  ) => readonly ConnectorConnectionListing[]
  readonly onToolsChanged: (tools: readonly McpTool[]) => void
}

interface OpenedAccount {
  readonly values: SecretValues
  release(): Promise<void>
}

export function createMcpPreparation(deps: McpPreparationDeps): BotConnectorPreparation {
  const openAccount = async (
    context: BotConnectorBotContext,
    accountEnv: readonly string[],
  ): Promise<OpenedAccount> => {
    if (accountEnv.length === 0) return { values: {}, release: async () => {} }
    const mine = deps.connections(context.subject.id, deps.definition.id)
    const first = mine[0]
    if (first === undefined) {
      throw new Error(
        "this MCP server needs an account of this bot; assign one in the bot's Connectors settings",
      )
    }
    const opened = await deps.openConnection(first.connectionId)
    if (opened.provider !== mcpProviderIdOf(deps.definition.id)) {
      await opened.release()
      throw new Error(`that account is not an account of "${deps.definition.name}"`)
    }
    try {
      return { values: mcpSecretAccessOf(opened.connection.access).values, release: opened.release }
    } catch (error) {
      await opened.release()
      throw error
    }
  }

  const start = async (
    context: BotConnectorBotContext,
    transport: StdioTransport,
    values: SecretValues,
    progress: (step: string) => void,
  ) => {
    if (transport.setup !== undefined) {
      progress("running the setup")
      await runSetup(context.environment, deps.definition.name, transport.setup, context.signal)
    }
    progress("starting the MCP server")
    const server = await startStdioServer(
      context.environment,
      transport,
      deps.definition.name,
      values,
      context.signal,
      deps,
    )
    try {
      const tools = await server.listTools(context.signal)
      if (!toolsMatch(deps.definition.id, deps.definition.tools, tools)) {
        deps.onToolsChanged(tools)
        throw new Error(CHANGED_TOOLS_TEXT)
      }
    } finally {
      await server.close()
    }
  }

  return {
    async prepare(context, progress) {
      if (deps.definition.state === "changed") throw new Error(CHANGED_TOOLS_TEXT)
      const transport = deps.definition.transport
      if (transport.kind !== "stdio") throw new Error("this MCP server does not run in a bot")
      progress(
        transport.accountEnv.length === 0 ? "reading the bot's environment" : "reading the account",
      )
      const account = await openAccount(context, transport.accountEnv)
      try {
        await start(context, transport, account.values, progress)
      } finally {
        await account.release()
      }
    },
  }
}
