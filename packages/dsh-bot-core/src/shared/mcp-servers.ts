import type { OAuthClientAuthMethod, OAuthClientKind } from "./connections"
import type { ConnectorPermission, ConnectorSessions } from "./connectors"

export const MCP_SERVER_ID = /^[a-z][a-z0-9_]{0,23}$/

export const MCP_SERVER_NAME_MAX = 64

export const MCP_SERVER_URL_MAX = 2048

export const MCP_HEADER_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/

export const MCP_ACCOUNT_TOKEN_MAX = 4096

export const MCP_ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/

export const MCP_ENV_NAME_MAX = 64

export const MCP_CONTROL_CHARACTER = /\p{Cc}/u

export const MCP_STDIO_COMMAND_MAX = 1024

export const MCP_STDIO_ARG_MAX = 8192

export const MCP_STDIO_ARGS_MAX = 256

export const MCP_STDIO_ARGS_LENGTH_MAX = 64 * 1024

export const MCP_STDIO_CWD_MAX = 4096

export const MCP_STDIO_ENV_MAX = 64

export const MCP_STDIO_ENV_VALUE_MAX = 8192

export const MCP_STDIO_ACCOUNT_ENV_MAX = 32

export const MCP_STDIO_SETUP_MAX = 64 * 1024

export const MCP_OAUTH_SCOPES_MAX = 32

export const MCP_OAUTH_SCOPE_MAX = 256

export const MCP_RESERVED_SERVER_IDS = [
  "connector",
  "desktop",
  "browser",
  "gmail",
  "gcal",
  "gdrive",
  "outline",
  "proton",
  "redmine",
] as const

export const mcpProviderIdOf = (serverId: string): string => `mcp-${serverId.replaceAll("_", "-")}`

export type McpServerState = "draft" | "active" | "changed"

export type McpAuthHeader =
  | { readonly kind: "bearer" }
  | { readonly kind: "header"; readonly name: string }

export type McpServerAuth =
  | { readonly kind: "none" }
  | { readonly kind: "header"; readonly header: McpAuthHeader }
  | { readonly kind: "oauth"; readonly scopes: readonly string[] }

export interface McpHttpTransport {
  readonly kind: "http"
  readonly url: string
}

export interface McpStdioTransport {
  readonly kind: "stdio"
  readonly command: string
  readonly args: readonly string[]
  readonly cwd?: string
  readonly env: Readonly<Record<string, string>>
  readonly accountEnv: readonly string[]
  readonly setup?: string
}

export type McpServerTransport = McpHttpTransport | McpStdioTransport

export interface McpToolSchema {
  readonly type: "object"
  readonly [keyword: string]: unknown
}

interface McpToolBase {
  readonly mcpName: string
  readonly description: string
  readonly inputSchema: McpToolSchema
  readonly annotations?: { readonly [hint: string]: unknown }
}

export interface McpUsableTool extends McpToolBase {
  readonly name: string
  readonly permission: ConnectorPermission
  readonly unusable?: undefined
}

export interface McpUnusableTool extends McpToolBase {
  readonly name?: undefined
  readonly permission?: undefined
  readonly unusable: string
}

export type McpPinnedTool = McpUsableTool | McpUnusableTool

export const mcpToolUsable = (tool: McpPinnedTool): tool is McpUsableTool =>
  tool.unusable === undefined

function canonicalJson(value: unknown): string {
  if (value === null) return "null"
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`
  if (typeof value === "object") {
    const entries = Object.entries(value as Readonly<Record<string, unknown>>).sort(
      ([left], [right]) => left.localeCompare(right),
    )
    const fields = entries.map(([key, entry]) => `${JSON.stringify(key)}:${canonicalJson(entry)}`)
    return `{${fields.join(",")}}`
  }
  return typeof value === "string" ? JSON.stringify(value) : String(value)
}

export const sameMcpValue = (left: unknown, right: unknown): boolean =>
  canonicalJson(left) === canonicalJson(right)

export interface McpServerDefinition {
  readonly id: string
  readonly name: string
  readonly transport: McpServerTransport
  readonly auth: McpServerAuth
  readonly sessions: ConnectorSessions
  readonly tools: readonly McpPinnedTool[]
  readonly state: McpServerState
}

export interface McpServerCreate {
  readonly id: string
  readonly name: string
  readonly transport: McpServerTransport
  readonly auth: McpServerAuth
  readonly sessions: ConnectorSessions
}

export interface McpServerChange {
  readonly name?: string
  readonly transport?: McpServerTransport
  readonly auth?: McpServerAuth
  readonly sessions?: ConnectorSessions
}

export type McpToolDifference =
  | { readonly kind: "added"; readonly mcpName: string }
  | { readonly kind: "removed"; readonly mcpName: string }
  | { readonly kind: "changed"; readonly mcpName: string }

export const MCP_PROBLEM_TOPICS = ["connector", "authorization", "tools"] as const

export type McpProblemTopic = (typeof MCP_PROBLEM_TOPICS)[number]

export interface McpProblemText {
  readonly en: string
  readonly ja: string
}

export interface McpServerProblem extends McpProblemText {
  readonly topic: McpProblemTopic
}

export interface McpOAuthDiscovery {
  readonly resource: string
  readonly resourceMetadataUrl: string
  readonly authorizationServer: string
  readonly authorizationEndpoint: string
  readonly tokenEndpoint: string
  readonly registrationEndpoint?: string
  readonly revocationEndpoint?: string
  readonly scopes: readonly string[]
  readonly scopesSupported: readonly string[]
  readonly tokenEndpointAuthMethods: readonly OAuthClientAuthMethod[]
  readonly discoveredAt: number
}

export interface McpOAuthClientState {
  readonly kind: OAuthClientKind
  readonly clientId?: string
  readonly secretSet: boolean
  readonly configured: boolean
}

export interface McpServerView extends McpServerDefinition {
  readonly oauth?: McpOAuthDiscovery
  readonly client?: McpOAuthClientState
  readonly loaded?: readonly McpPinnedTool[]
  readonly differences?: readonly McpToolDifference[]
  readonly problem?: McpServerProblem
}

export interface McpServersSnapshot {
  readonly available: boolean
  readonly servers: readonly McpServerView[]
}

export type McpToolLoadSource =
  | { readonly kind: "host" }
  | { readonly kind: "account"; readonly connectionId: string }
  | {
      readonly kind: "bot"
      readonly botId: string
      readonly connectionId?: string
    }

export type McpToolPermissions = Readonly<Record<string, ConnectorPermission>>

export interface BotMcpServersApi {
  watch(signal?: AbortSignal): AsyncIterable<McpServersSnapshot>
  create(draft: McpServerCreate): Promise<McpServerView>
  update(id: string, change: McpServerChange): Promise<McpServerView>
  deleteServer(id: string): Promise<McpServersSnapshot>
  discover(id: string): Promise<McpServerView>
  registerClient(id: string, origin: string): Promise<McpServerView>
  loadTools(id: string, source: McpToolLoadSource): Promise<McpServerView>
  pin(id: string, permissions: McpToolPermissions): Promise<McpServerView>
  setDefaultPermission(
    id: string,
    mcpName: string,
    permission: ConnectorPermission,
  ): Promise<McpServerView>
}

export interface McpServersBackend {
  snapshot(): McpServersSnapshot
  subscribe(listener: () => void): () => void
  create(input: unknown): Promise<McpServerView>
  update(id: unknown, change: unknown): Promise<McpServerView>
  deleteServer(id: unknown): Promise<McpServersSnapshot>
  discover(id: unknown): Promise<McpServerView>
  registerClient(id: unknown, origin: unknown): Promise<McpServerView>
  loadTools(id: unknown, source: unknown): Promise<McpServerView>
  pin(id: unknown, permissions: unknown): Promise<McpServerView>
  setDefaultPermission(id: unknown, mcpName: unknown, permission: unknown): Promise<McpServerView>
}

export const NO_MCP_SERVERS_PROBLEM =
  "MCP servers are not available: enable the plugin that provides them"
