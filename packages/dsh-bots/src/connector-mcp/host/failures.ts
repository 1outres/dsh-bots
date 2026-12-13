import {
  McpCallError,
  McpForbiddenError,
  McpHttpStatusError,
  McpProtocolError,
  McpProtocolVersionError,
  McpResponseError,
  McpUnauthorizedError,
  McpUnavailableError,
} from "@loutres/dsh-bot-core/mcp"

export class McpAccountError extends Error {
  constructor(readonly detail: string) {
    super(`this account cannot be used now: ${detail}`)
    this.name = "McpAccountError"
  }
}

export type McpFailure =
  | { readonly kind: "unauthorized" }
  | { readonly kind: "forbidden" }
  | { readonly kind: "account"; readonly detail: string }
  | { readonly kind: "unreachable"; readonly detail: string }
  | { readonly kind: "not-mcp" }
  | { readonly kind: "status"; readonly status: number }
  | { readonly kind: "protocol-version"; readonly version: string }
  | { readonly kind: "refused"; readonly detail: string }
  | { readonly kind: "failed"; readonly detail: string }

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

const UNREACHABLE_PREFIX = "the request to "

export function mcpFailureOf(error: unknown): McpFailure {
  if (error instanceof McpAccountError) return { kind: "account", detail: error.detail }
  if (error instanceof McpUnauthorizedError) return { kind: "unauthorized" }
  if (error instanceof McpForbiddenError) return { kind: "forbidden" }
  if (error instanceof McpProtocolVersionError) {
    return { kind: "protocol-version", version: error.version }
  }
  if (error instanceof McpHttpStatusError) {
    return error.status === 404 ? { kind: "not-mcp" } : { kind: "status", status: error.status }
  }
  if (error instanceof McpProtocolError || error instanceof McpResponseError) {
    return { kind: "not-mcp" }
  }
  if (error instanceof McpUnavailableError) return { kind: "unreachable", detail: error.reason }
  if (error instanceof McpCallError) return { kind: "refused", detail: error.message }
  const detail = messageOf(error)
  if (detail.startsWith(UNREACHABLE_PREFIX)) return { kind: "unreachable", detail }
  return { kind: "failed", detail }
}
