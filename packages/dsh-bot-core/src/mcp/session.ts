import { createMcpClient, type McpClientDeps, type McpRequestOptions } from "./client"
import {
  type McpCallResult,
  type McpServerInfo,
  type McpTool,
  PROTOCOL_VERSION,
  parseCallResult,
  parseInitialize,
  parseToolList,
} from "./protocol"
import type { McpTransport } from "./transport"

export interface McpClientInfo {
  readonly name: string
  readonly version: string
}

export interface McpTimeouts {
  readonly start: number
  readonly list: number
}

export interface McpSessionOptions {
  readonly transport: McpTransport
  readonly deadline: McpClientDeps["deadline"]
  readonly clientInfo: McpClientInfo
  readonly timeouts: McpTimeouts
  readonly signal: AbortSignal
}

export interface McpSession {
  readonly server: McpServerInfo
  listTools(signal: AbortSignal): Promise<readonly McpTool[]>
  callTool(name: string, args: object, options: McpRequestOptions): Promise<McpCallResult>
  onToolsChanged(listener: () => void): () => void
  readonly closed: Promise<void>
  close(): Promise<void>
}

export async function openMcpSession(options: McpSessionOptions): Promise<McpSession> {
  const toolChangeListeners = new Set<() => void>()
  const client = createMcpClient(options.transport, {
    deadline: options.deadline,
    onNotification(method) {
      if (method !== "notifications/tools/list_changed") return
      for (const listener of [...toolChangeListeners]) listener()
    },
  })
  const server = parseInitialize(
    await client.request(
      "initialize",
      {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: options.clientInfo,
      },
      { timeoutMs: options.timeouts.start, signal: options.signal },
    ),
  )
  await client.notify("notifications/initialized")
  return {
    server,
    async listTools(signal) {
      return parseToolList(
        await client.request("tools/list", {}, { timeoutMs: options.timeouts.list, signal }),
      )
    },
    async callTool(name, args, request) {
      return parseCallResult(await client.request("tools/call", { name, arguments: args }, request))
    },
    onToolsChanged(listener) {
      toolChangeListeners.add(listener)
      return () => {
        toolChangeListeners.delete(listener)
      }
    },
    closed: client.closed,
    close: () => options.transport.close(),
  }
}
