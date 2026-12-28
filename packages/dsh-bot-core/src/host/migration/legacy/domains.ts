import { z } from "zod"

const time = z.number().int().nonnegative()

export const LEGACY_PERMISSIONS = ["allow", "ask", "disallow"] as const
export const LEGACY_SESSIONS = ["main", "working", "bot"] as const
export const LEGACY_EVENT_DELIVERIES = ["off", "notify", "queue"] as const
export const LEGACY_CONNECTION_STATUSES = ["active", "needs-reauth", "revoked", "error"] as const
export const LEGACY_DECISIONS = ["approve", "reject"] as const

const statusReasonSchema = z.union([
  z.string(),
  z.strictObject({ en: z.string(), ja: z.string().optional() }),
])
const scopesSchema = z.array(z.string().min(1))
const referenceSchema = z.json()

const authoritySchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("oauth"),
    issuer: z.string().min(1),
    grantedScopes: scopesSchema,
  }),
  z.strictObject({ kind: z.literal("managed"), reference: referenceSchema }),
  z.strictObject({
    kind: z.literal("credential"),
    server: z.string().min(1),
    parameters: z.record(z.string(), z.string()),
  }),
  z.strictObject({ kind: z.literal("secret") }),
])

const connectionFields = {
  id: z.string().min(1),
  provider: z.string().min(1),
  services: z.array(z.string().min(1)),
  label: z.string().min(1),
  account: z.strictObject({
    subject: z.string().min(1),
    email: z.string().optional(),
    displayName: z.string().optional(),
  }),
  status: z.enum(LEGACY_CONNECTION_STATUSES),
  statusReason: statusReasonSchema.optional(),
  createdAt: time,
  authorizedAt: time,
}

const currentConnectionSchema = z.strictObject({ ...connectionFields, authority: authoritySchema })
const firstVersionConnectionSchema = z.strictObject({
  ...connectionFields,
  grantedScopes: scopesSchema,
  issuer: z.string().min(1),
})

export const legacyConnectionSchema = z.union([
  currentConnectionSchema,
  firstVersionConnectionSchema,
])
export type LegacyConnectionRecord = z.infer<typeof currentConnectionSchema>

export type LegacyStoredConnectionRecord = z.infer<typeof legacyConnectionSchema>

export interface LegacyCurrentConnectionRecord extends LegacyConnectionRecord {
  readonly account: {
    readonly subject: string
    readonly email?: string
    readonly displayName?: string
  }
  readonly statusReason?: { readonly en: string; readonly ja?: string }
}

export function currentLegacyConnection(
  record: LegacyStoredConnectionRecord,
): LegacyCurrentConnectionRecord {
  if (!("authority" in record)) {
    const { issuer, grantedScopes, statusReason, ...rest } = record
    return {
      ...rest,
      authority: { kind: "oauth", issuer, grantedScopes },
      ...(statusReason === undefined ? {} : { statusReason: textOf(statusReason) }),
    }
  }
  const { statusReason, ...rest } = record
  return {
    ...rest,
    ...(statusReason === undefined ? {} : { statusReason: textOf(statusReason) }),
  }
}

function textOf(reason: string | { readonly en: string; readonly ja?: string }) {
  return typeof reason === "string" ? { en: reason } : reason
}

export const legacyGrantSchema = z.object({
  botId: z.string().min(1),
  connectionId: z.string().min(1),
  assignedAt: time,
})
export type LegacyGrantRecord = z.infer<typeof legacyGrantSchema>

export const legacyWorkspaceGrantSchema = z.object({
  workspaceId: z.string().min(1),
  connectionId: z.string().min(1),
  assignedAt: time,
})
export type LegacyWorkspaceGrantRecord = z.infer<typeof legacyWorkspaceGrantSchema>

export const legacyClientSchema = z.object({
  provider: z.string().min(1),
  clientId: z.string().min(1),
  authMethod: z.enum(["none", "client_secret_post", "client_secret_basic"]).optional(),
  updatedAt: time,
})
export type LegacyClientRecord = z.infer<typeof legacyClientSchema>

export const legacyRemovalSchema = z.strictObject({
  connectionId: z.string().min(1),
  provider: z.string().min(1),
  subject: z.string().min(1),
  reference: referenceSchema,
  label: z.string().min(1),
  email: z.string().optional(),
  since: time,
  problem: z.string().optional(),
})
export type LegacyRemovalRecord = z.infer<typeof legacyRemovalSchema>

const legacyOriginSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("web") }),
  z.strictObject({
    kind: z.literal("channel"),
    channelId: z.string().min(1),
    channelName: z.string().min(1),
    person: z.string().min(1),
  }),
])

const decisionSchema = z.object({
  decision: z.enum(LEGACY_DECISIONS),
  origin: legacyOriginSchema,
  at: time,
})

const legacyStatusSchema = z.discriminatedUnion("state", [
  z.object({ state: z.literal("pending") }),
  z.object({ state: z.literal("approved"), decision: decisionSchema }),
  z.object({ state: z.literal("executing"), decision: decisionSchema, startedAt: time }),
  z.object({
    state: z.literal("succeeded"),
    decision: decisionSchema,
    startedAt: time,
    finishedAt: time,
    result: z.json(),
    text: z.string().optional(),
  }),
  z.object({
    state: z.literal("failed"),
    decision: decisionSchema,
    startedAt: time.optional(),
    finishedAt: time,
    reason: z.string(),
  }),
  z.object({
    state: z.literal("interrupted"),
    decision: decisionSchema,
    startedAt: time,
    finishedAt: time,
  }),
  z.object({ state: z.literal("rejected"), decision: decisionSchema }),
  z.object({ state: z.literal("expired"), finishedAt: time }),
  z.object({ state: z.literal("cancelled"), finishedAt: time }),
])

const previewSchema = z.object({
  title: z.string(),
  fields: z.array(z.object({ label: z.string(), value: z.string() })),
  body: z.string().optional(),
})

export const legacyActionSchema = z.object({
  id: z.string().min(1),
  botId: z.string().min(1),
  connectorId: z.string().min(1),
  tool: z.string().min(1),
  args: z.json(),
  preview: previewSchema,
  snapshot: z.json().optional(),
  connectionId: z.string().min(1).optional(),
  sessionId: z.string().min(1),
  createdAt: time,
  expiresAt: time,
  status: legacyStatusSchema,
})
export type LegacyActionRecord = z.infer<typeof legacyActionSchema>

export const legacyPermissionSchema = z.object({
  botId: z.string().min(1),
  connectorId: z.string().min(1),
  tool: z.string().min(1),
  connectionId: z.string().min(1).optional(),
  permission: z.enum(LEGACY_PERMISSIONS),
  updatedAt: time,
})
export type LegacyPermissionRecord = z.infer<typeof legacyPermissionSchema>

export const legacySettingsSchema = z.object({
  botId: z.string().min(1),
  connectorId: z.string().min(1),
  enabled: z.boolean(),
  values: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
  events: z.enum(LEGACY_EVENT_DELIVERIES).optional(),
  updatedAt: time,
})
export type LegacySettingsRecord = z.infer<typeof legacySettingsSchema>

export const legacyWorkspacePermissionSchema = z.object({
  workspaceId: z.string().min(1),
  connectorId: z.string().min(1),
  tool: z.string().min(1),
  connectionId: z.string().min(1).optional(),
  permission: z.enum(LEGACY_PERMISSIONS),
  updatedAt: time,
})
export type LegacyWorkspacePermissionRecord = z.infer<typeof legacyWorkspacePermissionSchema>

export const legacyWorkspaceSettingsSchema = z.object({
  workspaceId: z.string().min(1),
  connectorId: z.string().min(1),
  enabled: z.boolean(),
  values: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
  updatedAt: time,
})
export type LegacyWorkspaceSettingsRecord = z.infer<typeof legacyWorkspaceSettingsSchema>

const senderMatchSchema = z.strictObject({
  kind: z.enum(["address", "domain"]),
  value: z.string().min(1),
})

const senderRuleSchema = z.strictObject({
  match: senderMatchSchema,
  verdict: z.enum(["allow", "deny"]),
  decidedAt: time,
  origin: legacyOriginSchema,
})

export const legacySenderPolicySchema = z.object({
  connectionId: z.string().min(1),
  unknown: z.enum(["allow", "ask", "deny"]),
  rules: z.array(senderRuleSchema),
  updatedAt: time,
})
export type LegacySenderPolicyRecord = z.infer<typeof legacySenderPolicySchema>

export const legacyConnectorSenderSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("self") }),
  z.strictObject({ kind: z.literal("external"), address: z.string(), verified: z.boolean() }),
  z.strictObject({ kind: z.literal("anonymous") }),
])
export type LegacyConnectorSender = z.infer<typeof legacyConnectorSenderSchema>

const heldEventSchema = z.object({
  key: z.string().min(1),
  kind: z.string().min(1),
  occurredAt: time,
  summary: z.string(),
  ref: z.json(),
  sender: legacyConnectorSenderSchema,
})

const inquiryStatusSchema = z.discriminatedUnion("state", [
  z.object({ state: z.literal("pending") }),
  z.object({
    state: z.literal("answered"),
    choice: z.enum(["allow-address", "allow-domain", "deny-address", "deny-domain"]),
    origin: legacyOriginSchema,
    at: time,
  }),
  z.object({ state: z.literal("covered"), verdict: z.enum(["allow", "deny"]), at: time }),
  z.object({ state: z.literal("expired"), at: time }),
])

export const legacySenderInquirySchema = z.object({
  id: z.string().min(1),
  connectionId: z.string().min(1),
  connectorId: z.string().min(1),
  address: z.string().min(1),
  held: z.array(heldEventSchema),
  arrived: z.number().int().positive(),
  createdAt: time,
  updatedAt: time,
  expiresAt: time,
  status: inquiryStatusSchema,
})
export type LegacySenderInquiryRecord = z.infer<typeof legacySenderInquirySchema>

export const legacySenderMigrationSchema = z.object({
  connections: z.array(z.string().min(1)),
  at: time,
})

export const LEGACY_EVENT_STATES = ["new", "notified", "acked"] as const

export const legacyEventSchema = z.object({
  id: z.string().min(1),
  botId: z.string().min(1),
  connectorId: z.string().min(1),
  connectionId: z.string().min(1),
  key: z.string().min(1),
  kind: z.string().min(1),
  occurredAt: time,
  receivedAt: time,
  summary: z.string(),
  ref: z.json(),
  own: z.boolean(),
  gap: z.boolean(),
  state: z.enum(LEGACY_EVENT_STATES),
  sender: legacyConnectorSenderSchema.optional(),
})
export type LegacyEventRecord = z.infer<typeof legacyEventSchema>

export const legacyCursorSchema = z.object({
  connectionId: z.string().min(1),
  connectorId: z.string().min(1),
  cursor: z.json(),
  updatedAt: time,
})

const mcpToolSchemaValue = z.custom<Record<string, unknown>>(
  (value) =>
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    (value as { readonly type?: unknown }).type === "object",
)

const mcpPinnedToolSchema = z.object({
  mcpName: z.string().min(1),
  name: z.string().min(1).optional(),
  description: z.string(),
  inputSchema: mcpToolSchemaValue,
  annotations: z.record(z.string(), z.unknown()).optional(),
  permission: z.enum(LEGACY_PERMISSIONS).optional(),
  unusable: z.string().min(1).optional(),
})

const mcpHttpTransportSchema = z.strictObject({
  kind: z.literal("http"),
  url: z.string(),
})

const mcpStdioTransportSchema = z.strictObject({
  kind: z.literal("stdio"),
  command: z.string(),
  args: z.array(z.string()),
  cwd: z.string().optional(),
  env: z.record(z.string(), z.string()),
  accountEnv: z.array(z.string()),
  setup: z.string().optional(),
})

const mcpTransportSchema = z.union([mcpHttpTransportSchema, mcpStdioTransportSchema])

const mcpAuthSchema = z.union([
  z.strictObject({ kind: z.literal("none") }),
  z.strictObject({
    kind: z.literal("header"),
    header: z.union([
      z.strictObject({ kind: z.literal("bearer") }),
      z.strictObject({ kind: z.literal("header"), name: z.string() }),
    ]),
  }),
  z.strictObject({ kind: z.literal("oauth"), scopes: z.array(z.string()) }),
])

export const legacyMcpDefinitionSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  transport: mcpTransportSchema,
  auth: mcpAuthSchema,
  sessions: z.enum(LEGACY_SESSIONS),
  tools: z.array(mcpPinnedToolSchema),
  state: z.enum(["draft", "active", "changed"]),
})
export type LegacyMcpDefinition = z.infer<typeof legacyMcpDefinitionSchema>

const mcpDiscoverySchema = z.strictObject({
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
  discoveredAt: time,
})

export const legacyMcpServerSchema = z.strictObject({
  definition: legacyMcpDefinitionSchema,
  oauth: mcpDiscoverySchema.optional(),
  carried: z.array(mcpPinnedToolSchema),
  updatedAt: time,
})
export type LegacyMcpServerRecord = z.infer<typeof legacyMcpServerSchema>

export const LEGACY_MCP_DOMAIN = {
  name: "dsh_bot_mcp",
  version: 1,
  invalidRecords: "backup-and-skip",
  tables: {
    servers: { valueSchema: legacyMcpServerSchema },
  },
} as const

export const LEGACY_CONNECTIONS_DOMAIN = {
  name: "dsh_bot_connections",
  version: 4,
  compatibleVersions: [1, 2, 3],
  invalidRecords: "backup-and-skip",
  tables: {
    connections: { valueSchema: legacyConnectionSchema },
    grants: { valueSchema: legacyGrantSchema },
    clients: { valueSchema: legacyClientSchema },
    removals: { valueSchema: legacyRemovalSchema },
    workspace_grants: { valueSchema: legacyWorkspaceGrantSchema },
  },
} as const

export const LEGACY_CONNECTORS_DOMAIN = {
  name: "dsh_bot_connectors",
  version: 3,
  compatibleVersions: [1, 2],
  invalidRecords: "backup-and-skip",
  tables: {
    actions: { valueSchema: legacyActionSchema },
    permissions: { valueSchema: legacyPermissionSchema },
    settings: { valueSchema: legacySettingsSchema },
    workspace_settings: { valueSchema: legacyWorkspaceSettingsSchema },
    workspace_permissions: { valueSchema: legacyWorkspacePermissionSchema },
  },
} as const

export const LEGACY_EVENTS_DOMAIN = {
  name: "dsh_bot_connector_events",
  version: 1,
  invalidRecords: "backup-and-skip",
  tables: {
    events: { valueSchema: legacyEventSchema },
    cursors: { valueSchema: legacyCursorSchema },
  },
} as const

export const LEGACY_SENDERS_DOMAIN = {
  name: "dsh_bot_senders",
  version: 1,
  compatibleVersions: [],
  invalidRecords: "backup-and-skip",
  tables: {
    policies: { valueSchema: legacySenderPolicySchema },
    inquiries: { valueSchema: legacySenderInquirySchema },
    migrations: { valueSchema: legacySenderMigrationSchema },
  },
} as const
