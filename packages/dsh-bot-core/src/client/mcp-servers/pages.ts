export type McpServersPage =
  | { readonly kind: "list" }
  | { readonly kind: "add" }
  | { readonly kind: "server"; readonly id: string }

export const MCP_ADD_DETAIL = "add"

const SERVER_PREFIX = "server/"

export const mcpServerDetail = (id: string): string => `${SERVER_PREFIX}${encodeURIComponent(id)}`

export function mcpServersPageOf(detail: string | null): McpServersPage {
  if (detail === MCP_ADD_DETAIL) return { kind: "add" }
  if (detail?.startsWith(SERVER_PREFIX) === true) {
    const id = decodeURIComponent(detail.slice(SERVER_PREFIX.length))
    if (id !== "") return { kind: "server", id }
  }
  return { kind: "list" }
}
