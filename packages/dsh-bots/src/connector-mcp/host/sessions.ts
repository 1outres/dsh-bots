import type {
  BotConnectorJsonArgs,
  ConnectorRunSubject,
  McpServerDefinition,
} from "@loutres/dsh-bot-core"
import {
  createHttpTransport,
  type McpCallResult,
  type McpHttpSender,
  type McpSession,
  McpSessionExpiredError,
  type McpTool,
  openMcpSession,
} from "@loutres/dsh-bot-core/mcp"
import {
  CALL_TIMEOUT_MS,
  LIST_TIMEOUT_MS,
  MAX_RESPONSE_BYTES,
  MCP_CLIENT_INFO,
  START_TIMEOUT_MS,
} from "./sender"
import { CHANGED_TOOLS_TEXT } from "./texts"
import { toolsMatch } from "./tools"

export const SESSION_IDLE_MS = 10 * 60_000

const UNREGISTERED_TEXT = "the MCP server is no longer registered"

export interface McpSessionUse {
  readonly subject: ConnectorRunSubject
  readonly connectionId?: string
  readonly signal: AbortSignal
}

export interface McpSessionAccount {
  readonly sender: McpHttpSender
  release(): Promise<void>
}

export interface McpSessionsDeps {
  readonly definition: McpServerDefinition
  readonly account: (connectionId: string) => Promise<McpSessionAccount>
  readonly serverSender: () => McpHttpSender
  readonly onToolsChanged: (tools: readonly McpTool[]) => void
  readonly later: (ms: number, work: () => void) => () => void
  readonly warn: (message: string) => void
}

export interface McpSessions {
  call(use: McpSessionUse, mcpName: string, args: BotConnectorJsonArgs): Promise<McpCallResult>
  close(): Promise<void>
}

interface Entry {
  readonly key: string
  readonly release: () => Promise<void>
  readonly session: McpSession
  readonly controller: AbortController
  cancelIdle: () => void
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

export function createMcpSessions(deps: McpSessionsDeps): McpSessions {
  const entries = new Map<string, Entry>()
  const opening = new Map<string, Promise<Entry>>()
  let closed = false
  let changed = false

  const keyOf = (use: McpSessionUse) =>
    `${use.subject.kind}:${use.subject.id}:${use.connectionId ?? ""}`

  const release = async (entry: Entry) => {
    entry.cancelIdle()
    try {
      await entry.session.close()
    } catch (error) {
      deps.warn(`bot-connector-mcp: could not close an MCP session: ${messageOf(error)}`)
    }
    entry.controller.abort()
    try {
      await entry.release()
    } catch (error) {
      deps.warn(`bot-connector-mcp: could not release an MCP account: ${messageOf(error)}`)
    }
  }

  const drop = async (entry: Entry) => {
    if (entries.get(entry.key) !== entry) return
    entries.delete(entry.key)
    await release(entry)
  }

  const touch = (entry: Entry) => {
    entry.cancelIdle()
    entry.cancelIdle = deps.later(SESSION_IDLE_MS, () => {
      void drop(entry)
    })
  }

  const readTools = async (entry: Entry): Promise<readonly McpTool[]> => {
    const tools = await entry.session.listTools(entry.controller.signal)
    if (!toolsMatch(deps.definition.id, deps.definition.tools, tools)) {
      changed = true
      deps.onToolsChanged(tools)
    }
    return tools
  }

  const open = async (use: McpSessionUse, key: string): Promise<Entry> => {
    if (closed) throw new Error(UNREGISTERED_TEXT)
    if (use.connectionId === undefined && deps.definition.auth.kind !== "none") {
      throw new Error("choose an account before you call this server")
    }
    const account =
      use.connectionId === undefined
        ? { sender: deps.serverSender(), release: async () => {} }
        : await deps.account(use.connectionId)
    if (closed) {
      await account.release()
      throw new Error(UNREGISTERED_TEXT)
    }
    const controller = new AbortController()
    let session: McpSession | undefined
    try {
      session = await openMcpSession({
        transport: createHttpTransport({
          sender: account.sender,
          maxResponseBytes: MAX_RESPONSE_BYTES,
          timeoutMs: CALL_TIMEOUT_MS,
        }),
        deadline: (ms) => AbortSignal.timeout(ms),
        clientInfo: MCP_CLIENT_INFO,
        timeouts: { start: START_TIMEOUT_MS, list: LIST_TIMEOUT_MS },
        signal: controller.signal,
      })
      const entry: Entry = {
        key,
        release: () => account.release(),
        session,
        controller,
        cancelIdle: () => {},
      }
      session.onToolsChanged(() => {
        if (entries.get(key) !== entry) return
        readTools(entry).catch((error: unknown) => {
          deps.warn(`bot-connector-mcp: could not read the tools again: ${messageOf(error)}`)
        })
      })
      if (closed) throw new Error(UNREGISTERED_TEXT)
      entries.set(key, entry)
      touch(entry)
      const tools = await readTools(entry)
      if (!toolsMatch(deps.definition.id, deps.definition.tools, tools)) {
        throw new Error(CHANGED_TOOLS_TEXT)
      }
      return entry
    } catch (error) {
      entries.delete(key)
      if (session !== undefined) await session.close().catch(() => {})
      await account.release().catch(() => {})
      controller.abort()
      throw error
    }
  }

  const entryFor = async (use: McpSessionUse): Promise<Entry> => {
    const key = keyOf(use)
    const existing = entries.get(key)
    if (existing !== undefined) return existing
    const pending = opening.get(key)
    if (pending !== undefined) return pending
    const started = open(use, key)
    opening.set(key, started)
    try {
      return await started
    } finally {
      opening.delete(key)
    }
  }

  const call = async (
    use: McpSessionUse,
    mcpName: string,
    args: BotConnectorJsonArgs,
  ): Promise<McpCallResult> => {
    if (changed) throw new Error(CHANGED_TOOLS_TEXT)
    if (closed) throw new Error(UNREGISTERED_TEXT)
    const entry = await entryFor(use)
    touch(entry)
    try {
      return await entry.session.callTool(mcpName, args, {
        timeoutMs: CALL_TIMEOUT_MS,
        signal: use.signal,
      })
    } catch (error) {
      if (!(error instanceof McpSessionExpiredError)) throw error
      await drop(entry)
      const retried = await entryFor(use)
      touch(retried)
      return retried.session.callTool(mcpName, args, {
        timeoutMs: CALL_TIMEOUT_MS,
        signal: use.signal,
      })
    }
  }

  return {
    call,
    async close() {
      closed = true
      const all = [...entries.values()]
      entries.clear()
      await Promise.all(all.map((entry) => release(entry)))
    },
  }
}
