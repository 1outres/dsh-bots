import { McpProtocolError, McpUnavailableError } from "@1outres/dsh-bot-core/mcp"

export function mcpErrorText(error: unknown): string | undefined {
  if (error instanceof McpUnavailableError) {
    return `Playwright MCP is not reachable: ${error.reason}`
  }
  if (error instanceof McpProtocolError) {
    return `Playwright MCP answered something unexpected: ${error.detail}`
  }
  return undefined
}
