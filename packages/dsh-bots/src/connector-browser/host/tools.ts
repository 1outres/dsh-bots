import type {
  ConnectorJsonObject,
  ConnectorPreview,
  ToolResult,
} from "@loutres/dsh-connectors/contract"
import { McpCallError, toolSchema } from "@loutres/dsh-connectors/mcp"
import type { OfferedTool } from "./catalog"
import type { BrowserConnections } from "./connections"
import { mcpErrorText } from "./mcp/errors"
import { resultOf } from "./result"
import type { BrowserRun } from "./run"
import type { BrowserAttachment } from "./session"
import { type BrowserToolDefinition, browserSchemaTool } from "./tool"

export const MAX_RESULT_CHARS = 128_000
export const CALL_TIMEOUT_MS = 180_000
export const EXCLUSIVE_PAGE = "page"

const RECONNECTED =
  "Note: the connection to the browser was opened again since your last call (the tabs and the page stay as they were). Element refs of earlier snapshots no longer work: take a new browser_snapshot. The previous call was not repeated."

export function previewOf(name: string, args: ConnectorJsonObject): ConnectorPreview {
  return {
    title: `Run browser_${name} in the bot's browser?`,
    fields: Object.entries(args).map(([label, value]) => {
      const text = typeof value === "string" ? value : JSON.stringify(value)
      return { label, value: text.length > 300 ? `${text.slice(0, 300)}…` : text }
    }),
  }
}

export function explain(error: unknown): Error {
  const mcp = mcpErrorText(error)
  if (mcp !== undefined) {
    return new Error(
      `${mcp}. The next browser call starts it again; take a browser_snapshot before repeating anything.`,
    )
  }
  if (error instanceof McpCallError) return new Error(`Playwright MCP: ${error.message}`)
  return error instanceof Error ? error : new Error(String(error))
}

export type PageEvaluation =
  | { readonly function: string }
  | { readonly function: string; readonly target: string; readonly element: string }

export async function evaluateInPage(run: BrowserRun, page: PageEvaluation): Promise<void> {
  let result: Awaited<ReturnType<BrowserAttachment["mcp"]["callTool"]>>
  try {
    result = await run.attachment.mcp.callTool(
      "browser_evaluate",
      "target" in page
        ? { element: page.element, target: page.target, function: page.function }
        : { function: page.function },
      { signal: run.signal, timeoutMs: 30_000 },
    )
  } catch (error) {
    throw explain(error)
  }
  if (result.isError) {
    const text = result.content.flatMap((block) => (block.type === "text" ? [block.text] : []))
    throw new Error(
      `Playwright MCP: ${text.join("\n").slice(0, 2_000) || "the target was not found"}`,
    )
  }
}

export function withReconnection(
  result: ToolResult,
  connections: BrowserConnections,
  botId: string,
): ToolResult {
  if (!connections.takeReconnected(botId)) return result
  return {
    ...result,
    text: [RECONNECTED, ...(result.text === undefined ? [] : [result.text])].join("\n\n"),
  }
}

export function browserTools(
  offered: readonly OfferedTool[],
  connections: BrowserConnections,
): readonly BrowserToolDefinition[] {
  return offered.map((entry): BrowserToolDefinition => {
    return browserSchemaTool({
      name: entry.name,
      description: entry.upstream.description,
      inputSchema: toolSchema(entry.upstream.inputSchema, entry.upstream.name),
      permission: entry.permission,
      readOnly: entry.readOnly,
      exclusive: EXCLUSIVE_PAGE,
      maxResultChars: MAX_RESULT_CHARS,
      preview: (args) => previewOf(entry.name, args),
      async execute(args, run) {
        let result: ToolResult
        try {
          result = await resultOf(
            await run.attachment.mcp.callTool(entry.upstream.name, args, {
              signal: run.signal,
              timeoutMs: CALL_TIMEOUT_MS,
            }),
            run,
          )
        } catch (error) {
          throw explain(error)
        }
        return withReconnection(result, connections, run.subject.id)
      },
    })
  })
}
