import type { BotEnvironment } from "@loutres/dsh-bot-core/capabilities"
import {
  createStdioTransport,
  type McpCallResult,
  type McpClientDeps,
  type McpSession,
  type McpTool,
  openMcpSession,
} from "@loutres/dsh-connectors/mcp"
import type { VmUser } from "../../../vm-agent"
import { CDP_ENDPOINT, MCP_CLI, OUTPUT_MAX_BYTES, outputDir } from "../vm/layout"
import { mcpErrorText } from "./errors"

export const MAX_SERVER_LINE_BYTES = 48 << 20
const START_TIMEOUT_MS = 60_000
const LIST_TIMEOUT_MS = 30_000

export interface McpServer {
  readonly server: { readonly name: string; readonly version: string }
  listTools(signal: AbortSignal): Promise<readonly McpTool[]>
  callTool(
    name: string,
    args: object,
    options: { readonly signal: AbortSignal; readonly timeoutMs: number },
  ): Promise<McpCallResult>
  readonly ended: Promise<unknown>
  close(): void
}

export function serverArgv(user: VmUser, toolArguments: readonly string[]): readonly string[] {
  return [
    "node",
    MCP_CLI,
    ...toolArguments,
    "--cdp-endpoint",
    CDP_ENDPOINT,
    "--codegen",
    "none",
    "--file-paths",
    "absolute",
    "--output-dir",
    outputDir(user),
    "--output-max-size",
    String(OUTPUT_MAX_BYTES),
  ]
}

export async function startServer(
  environment: BotEnvironment,
  user: VmUser,
  toolArguments: readonly string[],
  signal: AbortSignal,
  deps: McpClientDeps,
): Promise<McpServer> {
  const process = await environment.spawn({ argv: serverArgv(user, toolArguments), signal })
  const transport = createStdioTransport(process, { maxLineBytes: MAX_SERVER_LINE_BYTES })
  let session: McpSession
  try {
    session = await openMcpSession({
      transport,
      deadline: deps.deadline,
      clientInfo: { name: "dsh-bot-connector-browser", version: "1" },
      timeouts: { start: START_TIMEOUT_MS, list: LIST_TIMEOUT_MS },
      signal,
    })
  } catch (error) {
    process.terminate()
    const log = process.stderr().trim()
    const reason = mcpErrorText(error) ?? (error instanceof Error ? error.message : String(error))
    throw new Error(log === "" ? reason : `${reason} (${log.split("\n").slice(-3).join("; ")})`)
  }
  return {
    server: session.server,
    listTools: (listSignal) => session.listTools(listSignal),
    callTool: (name, args, options) => session.callTool(name, args, options),
    ended: Promise.race([process.done, session.closed]),
    close: () => process.terminate(),
  }
}
