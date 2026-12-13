import {
  CONNECTOR_PERMISSIONS,
  CONNECTOR_SESSIONS,
  type McpInputIssue,
  type McpOAuthDiscovery,
  type McpPinnedTool,
  type McpServerAuth,
  type McpServerChange,
  type McpServerCreate,
  type McpServerDefinition,
  type McpServerTransport,
  mcpAuthIssue,
  mcpIdIssue,
  mcpNameIssue,
  mcpTransportIssue,
  sameMcpValue,
} from "@loutres/dsh-bot-core"
import { z } from "zod"
import { inputIssueText, STDIO_AUTH_TEXT } from "./texts"

const toolSchemaValue = z.custom<McpPinnedTool["inputSchema"]>(
  (value) =>
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    (value as { readonly type?: unknown }).type === "object",
  { message: 'the tool schema must be an object with "type": "object"' },
)

const annotationsValue = z.record(z.string(), z.unknown())

const pinnedToolSchema = z.object({
  mcpName: z.string().min(1),
  name: z.string().min(1).optional(),
  description: z.string(),
  inputSchema: toolSchemaValue,
  annotations: annotationsValue.optional(),
  permission: z.enum(CONNECTOR_PERMISSIONS).optional(),
  unusable: z.string().min(1).optional(),
})

const httpTransportSchema = z.strictObject({
  kind: z.literal("http"),
  url: z.string(),
})

const stdioTransportSchema = z.strictObject({
  kind: z.literal("stdio"),
  command: z.string(),
  args: z.array(z.string()),
  cwd: z.string().optional(),
  env: z.record(z.string(), z.string()),
  accountEnv: z.array(z.string()),
  setup: z.string().optional(),
})

const transportSchema = z.union([httpTransportSchema, stdioTransportSchema])

const headerSchema = z.union([
  z.strictObject({ kind: z.literal("bearer") }),
  z.strictObject({ kind: z.literal("header"), name: z.string() }),
])

const authSchema = z.union([
  z.strictObject({ kind: z.literal("none") }),
  z.strictObject({ kind: z.literal("header"), header: headerSchema }),
  z.strictObject({ kind: z.literal("oauth"), scopes: z.array(z.string()) }),
])

export const definitionSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  transport: transportSchema,
  auth: authSchema,
  sessions: z.enum(CONNECTOR_SESSIONS),
  tools: z.array(pinnedToolSchema),
  state: z.enum(["draft", "active", "changed"]),
})

const discoverySchema = z.strictObject({
  resource: z.string().min(1),
  resourceMetadataUrl: z.string().min(1),
  authorizationServer: z.string().min(1),
  authorizationEndpoint: z.string().min(1),
  tokenEndpoint: z.string().min(1),
  registrationEndpoint: z.string().min(1).optional(),
  revocationEndpoint: z.string().min(1).optional(),
  scopes: z.array(z.string()),
  scopesSupported: z.array(z.string()),
  tokenEndpointAuthMethods: z.array(z.enum(["none", "client_secret_post", "client_secret_basic"])),
  discoveredAt: z.number().int().nonnegative(),
})

export const mcpServerRecordSchema = z.strictObject({
  definition: definitionSchema,
  oauth: discoverySchema.optional(),
  carried: z.array(pinnedToolSchema),
  updatedAt: z.number().int().nonnegative(),
})

export interface McpServerRecord {
  readonly definition: McpServerDefinition
  readonly oauth?: McpOAuthDiscovery
  readonly carried: readonly McpPinnedTool[]
  readonly updatedAt: number
}

export const MCP_DOMAIN = {
  name: "dsh_bot_mcp",
  version: 1,
  invalidRecords: "backup-and-skip",
  tables: {
    servers: { valueSchema: mcpServerRecordSchema },
  },
} as const

const createSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  transport: transportSchema,
  auth: authSchema,
  sessions: z.enum(CONNECTOR_SESSIONS),
})

const changeSchema = z.strictObject({
  name: z.string().optional(),
  transport: transportSchema.optional(),
  auth: authSchema.optional(),
  sessions: z.enum(CONNECTOR_SESSIONS).optional(),
})

const issueOf = (error: z.ZodError) => {
  const issue = error.issues[0]
  const at = issue?.path.length ? ` at ${issue.path.map(String).join(".")}` : ""
  return `${issue?.message ?? "malformed"}${at}`
}

const checked = <T>(issue: McpInputIssue | undefined, value: T): T => {
  if (issue !== undefined) throw new Error(inputIssueText(issue))
  return value
}

const normalizedName = (value: string): string => {
  const name = value.trim()
  return checked(mcpNameIssue(name), name)
}

const checkedTransport = (transport: McpServerTransport): McpServerTransport =>
  checked(mcpTransportIssue(transport), transport)

export function checkTransportAuth(transport: McpServerTransport, auth: McpServerAuth): void {
  if (transport.kind === "stdio" && auth.kind !== "none") throw new Error(STDIO_AUTH_TEXT)
}

const checkedAuth = (auth: McpServerAuth): McpServerAuth => checked(mcpAuthIssue(auth), auth)

export function parseServerId(value: unknown): string {
  if (typeof value !== "string") throw new Error(inputIssueText({ kind: "id-format" }))
  return checked(mcpIdIssue(value), value)
}

export function parseCreate(input: unknown): McpServerCreate {
  const parsed = createSchema.safeParse(input)
  if (!parsed.success) throw new Error(issueOf(parsed.error))
  const transport = checkedTransport(parsed.data.transport)
  const auth = checkedAuth(parsed.data.auth)
  checkTransportAuth(transport, auth)
  return {
    id: parseServerId(parsed.data.id),
    name: normalizedName(parsed.data.name),
    transport,
    auth,
    sessions: parsed.data.sessions,
  }
}

export function parseChange(input: unknown): McpServerChange {
  const parsed = changeSchema.safeParse(input)
  if (!parsed.success) throw new Error(issueOf(parsed.error))
  const change: {
    name?: string
    transport?: McpServerTransport
    auth?: McpServerAuth
    sessions?: McpServerCreate["sessions"]
  } = {}
  if (parsed.data.name !== undefined) change.name = normalizedName(parsed.data.name)
  if (parsed.data.transport !== undefined) {
    change.transport = checkedTransport(parsed.data.transport)
  }
  if (parsed.data.auth !== undefined) change.auth = checkedAuth(parsed.data.auth)
  if (parsed.data.sessions !== undefined) change.sessions = parsed.data.sessions
  return change
}

export interface McpChangeResult {
  readonly record: McpServerRecord
  readonly authChanged: boolean
  readonly reopened: boolean
}

export function applyChange(
  current: McpServerRecord,
  change: McpServerChange,
  now: number,
): McpChangeResult {
  const { definition } = current
  const name = change.name ?? definition.name
  const sessions = change.sessions ?? definition.sessions
  const auth = change.auth ?? definition.auth
  const transport = change.transport ?? definition.transport
  checkTransportAuth(transport, auth)
  const authChanged = !sameMcpValue(auth, definition.auth)
  const reopened = authChanged || !sameMcpValue(transport, definition.transport)
  const carried =
    reopened && definition.tools.length > 0
      ? definition.tools
      : (current.carried as McpPinnedTool[])
  return {
    authChanged,
    reopened,
    record: {
      definition: {
        ...definition,
        name,
        sessions,
        auth,
        transport,
        ...(reopened ? { state: "draft", tools: [] } : {}),
      },
      carried,
      updatedAt: now,
    },
  }
}

export function oauthScopesOf(record: McpServerRecord): readonly string[] {
  const { auth } = record.definition
  if (auth.kind !== "oauth") return []
  return auth.scopes.length > 0 ? auth.scopes : (record.oauth?.scopes ?? [])
}

export function definitionOf(create: McpServerCreate): McpServerDefinition {
  return {
    id: create.id,
    name: create.name,
    transport: create.transport,
    auth: create.auth,
    sessions: create.sessions,
    tools: [],
    state: "draft",
  }
}
