import type {
  ConnectionProviderView,
  OAuthClientView,
  OAuthConnectionView,
} from "../../src/shared/connections"
import type {
  McpOAuthDiscovery,
  McpServerView,
  McpUnusableTool,
  McpUsableTool,
} from "../../src/shared/mcp-servers"

export const URL_TEXT = "https://mcp.example.com/mcp"

export const echo: McpUsableTool = {
  mcpName: "echo",
  name: "echo",
  description: "Say it back",
  inputSchema: { type: "object" },
  annotations: { readOnlyHint: true },
  permission: "allow",
}

export const writeNote: McpUsableTool = {
  mcpName: "write-note",
  name: "write_note",
  description: 'Write a note (MCP tool "write-note")',
  inputSchema: { type: "object" },
  permission: "ask",
}

export const broken: McpUnusableTool = {
  mcpName: "broken",
  description: "Broken",
  inputSchema: { type: "object" },
  unusable: "its input schema cannot be converted: broken.properties.a.unknown",
}

export const server = (change: Partial<McpServerView> = {}): McpServerView => ({
  id: "notes",
  name: "Notes",
  transport: { kind: "http", url: URL_TEXT },
  auth: { kind: "header", header: { kind: "bearer" } },
  sessions: "main",
  tools: [],
  state: "draft",
  ...change,
})

export const stdioServer = (change: Partial<McpServerView> = {}): McpServerView =>
  server({
    id: "files",
    name: "Files",
    transport: {
      kind: "stdio",
      command: "npx",
      args: ["-y", "@acme/files"],
      env: { MODE: "fast" },
      accountEnv: ["FILES_TOKEN"],
    },
    auth: { kind: "none" },
    ...change,
  })

export const AUTH_SERVER_TEXT = "https://auth.example.com"

export const discovery: McpOAuthDiscovery = {
  resource: URL_TEXT,
  resourceMetadataUrl: "https://mcp.example.com/.well-known/oauth-protected-resource/mcp",
  authorizationServer: AUTH_SERVER_TEXT,
  authorizationEndpoint: `${AUTH_SERVER_TEXT}/authorize`,
  tokenEndpoint: `${AUTH_SERVER_TEXT}/token`,
  registrationEndpoint: `${AUTH_SERVER_TEXT}/register`,
  scopes: ["notes:read"],
  scopesSupported: ["notes:read", "notes:write"],
  tokenEndpointAuthMethods: ["none"],
  discoveredAt: 0,
}

export const oauthServer = (change: Partial<McpServerView> = {}): McpServerView =>
  server({
    auth: { kind: "oauth", scopes: [] },
    oauth: discovery,
    client: { kind: "registered", clientId: "client-1", secretSet: false, configured: true },
    ...change,
  })

export const oauthProvider = (client: OAuthClientView): ConnectionProviderView => ({
  id: "mcp-notes",
  name: "Notes",
  services: [{ connectorId: "notes", name: "notes", scopes: [] }],
  method: { kind: "oauth", client, callbackPath: "/bot-core/oauth/callback" },
  identity: "named",
  development: false,
})

export const oauthAccount: OAuthConnectionView = {
  id: "conn-2",
  provider: "mcp-notes",
  method: "oauth",
  services: ["notes"],
  label: "office",
  account: { subject: "conn-2", displayName: "office" },
  grantedScopes: ["notes:read"],
  status: "active",
  createdAt: 0,
  authorizedAt: 0,
  bots: [],
}
