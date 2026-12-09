import type {
  BotConnectorAttachment,
  BotConnectorAttachmentSource,
  BotConnectorBotContext,
  McpServerDefinition,
} from "@1outres/dsh-bot-core"
import type { McpCallResult, McpClientDeps, McpTool } from "@1outres/dsh-bot-core/mcp"
import { type McpStdioServer, type SecretValues, startStdioServer } from "./stdio"
import { CHANGED_TOOLS_TEXT } from "./texts"
import { toolsMatch } from "./tools"

export interface McpStdioCall {
  readonly connectionId?: string
  readonly values: SecretValues
  readonly signal: AbortSignal
  readonly mcpName: string
  readonly args: object
}

export interface McpStdioCallResult {
  readonly result: McpCallResult
  readonly restarted: boolean
}

export interface McpStdioAttachment {
  call(call: McpStdioCall): Promise<McpStdioCallResult>
  close(): Promise<void>
}

export interface McpAttachmentDeps extends McpClientDeps {
  readonly definition: McpServerDefinition
  readonly onToolsChanged: (tools: readonly McpTool[]) => void
  readonly warn: (message: string) => void
}

interface Entry {
  readonly server: McpStdioServer
  alive: boolean
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

const CALL_TIMEOUT_MS = 120_000

const UNREGISTERED_TEXT = "the MCP server is no longer registered"

export function createMcpStdioAttachment(
  context: BotConnectorBotContext,
  deps: McpAttachmentDeps,
): McpStdioAttachment {
  const transport = deps.definition.transport
  if (transport.kind !== "stdio") throw new Error("this MCP server does not run in a bot")
  const entries = new Map<string, Entry>()
  const opening = new Map<string, Promise<Entry>>()
  let closed = false
  let changed = false

  const noticeChange = (tools: readonly McpTool[]) => {
    changed = true
    deps.onToolsChanged(tools)
  }

  const stop = async (entry: Entry) => {
    entry.alive = false
    await entry.server.close().catch((error: unknown) => {
      deps.warn(`bot-connector-mcp: could not close an MCP server: ${messageOf(error)}`)
    })
  }

  const start = async (values: SecretValues): Promise<Entry> => {
    if (closed) throw new Error(UNREGISTERED_TEXT)
    if (deps.definition.state === "changed") throw new Error(CHANGED_TOOLS_TEXT)
    const server = await startStdioServer(
      context.environment,
      transport,
      deps.definition.name,
      values,
      context.signal,
      deps,
    )
    const entry: Entry = { server, alive: true }
    void server.ended.then(
      () => {
        entry.alive = false
      },
      () => {
        entry.alive = false
      },
    )
    server.onToolsChanged(() => {
      server
        .listTools(context.signal)
        .then(noticeChange)
        .catch((error: unknown) => {
          deps.warn(`bot-connector-mcp: could not read the tools again: ${messageOf(error)}`)
        })
    })
    if (closed) {
      await stop(entry)
      throw new Error(UNREGISTERED_TEXT)
    }
    try {
      const tools = await server.listTools(context.signal)
      if (!toolsMatch(deps.definition.id, deps.definition.tools, tools)) {
        await stop(entry)
        noticeChange(tools)
        throw new Error(CHANGED_TOOLS_TEXT)
      }
    } catch (error) {
      await stop(entry)
      throw error
    }
    return entry
  }

  return {
    async call(call) {
      if (changed) throw new Error(CHANGED_TOOLS_TEXT)
      if (closed) throw new Error(UNREGISTERED_TEXT)
      const key = call.connectionId ?? ""
      let entry = entries.get(key)
      const restarted = entry !== undefined && !entry.alive
      if (entry !== undefined && !entry.alive) {
        await stop(entry)
        entries.delete(key)
        entry = undefined
      }
      if (entry === undefined) {
        let pending = opening.get(key)
        if (pending === undefined) {
          pending = start(call.values)
          opening.set(key, pending)
        }
        try {
          entry = await pending
        } finally {
          if (opening.get(key) === pending) opening.delete(key)
        }
        if (closed) {
          await stop(entry)
          throw new Error(UNREGISTERED_TEXT)
        }
        entries.set(key, entry)
      }
      const result = await entry.server.callTool(call.mcpName, call.args, {
        signal: call.signal,
        timeoutMs: CALL_TIMEOUT_MS,
      })
      return { result, restarted }
    },
    async close() {
      if (closed) return
      closed = true
      const all = [...entries.values()]
      entries.clear()
      await Promise.all(all.map((entry) => stop(entry)))
    },
  }
}

export function mcpStdioAttachment(
  deps: McpAttachmentDeps,
): BotConnectorAttachmentSource<McpStdioAttachment> {
  return {
    async open(context): Promise<BotConnectorAttachment<McpStdioAttachment>> {
      const value = createMcpStdioAttachment(context, deps)
      return { value, dispose: () => value.close() }
    },
  }
}
