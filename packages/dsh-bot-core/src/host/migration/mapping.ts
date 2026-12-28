import type {
  ConnectionGrantSecret,
  EntryValues,
  ImportedClient,
  ImportedConnection,
  ImportedEntry,
  TargetOverride,
  TargetRef,
  ToolPermissionOverride,
} from "@loutres/dsh-connectors/contract"
import {
  type McpOAuthDiscovery,
  type McpPinnedTool,
  type McpServerAuth,
  type McpServerInput,
  type McpServerTool,
  type McpServerTransport,
  type McpSourceState,
  type McpToolAnnotations,
  type McpToolSchema,
  mcpProviderIdOf,
  mcpToolName,
  mcpToolPermission,
} from "@loutres/dsh-connectors/mcp"
import type { SenderPolicy, SenderRule } from "@loutres/dsh-connectors-default/mail-service"
import {
  type CredentialRead,
  readLegacyClientSecret,
  readLegacyCredentialSecrets,
  readLegacyGrant,
  readLegacySecretValues,
} from "./legacy/credentials"
import type {
  LegacyClientRecord,
  LegacyCurrentConnectionRecord,
  LegacyMcpDefinition,
  LegacyMcpServerRecord,
  LegacyPermissionRecord,
  LegacySenderPolicyRecord,
  LegacySettingsRecord,
  LegacyWorkspacePermissionRecord,
  LegacyWorkspaceSettingsRecord,
} from "./legacy/domains"
import type { LegacySnapshot } from "./legacy/read"
import type { ReadCredential } from "./tables"

export type LegacySubject =
  | { readonly kind: "bot"; readonly id: string }
  | { readonly kind: "workspace"; readonly id: string }

export const subjectId = (subject: LegacySubject) => subject.id

export const subjectRef = (subject: LegacySubject): TargetRef => ({
  kind: subject.kind,
  id: subject.id,
})

export const isLegacySpecialConnector = (connectorId: string) =>
  connectorId === "desktop" || connectorId === "browser"

const baseValues = { accounts: [], settings: {}, permissions: {} } satisfies EntryValues

export function catalogImportedEntry(
  connector: string,
  records: {
    readonly bots: readonly LegacySettingsRecord[]
    readonly workspaces: readonly LegacyWorkspaceSettingsRecord[]
  },
): ImportedEntry {
  const updated = [
    ...records.bots.map((record) => record.updatedAt),
    ...records.workspaces.map((record) => record.updatedAt),
  ]
  return {
    source: { id: "catalog", input: { connector } },
    scope: { kind: "global" },
    base: { ...baseValues },
    initially: { bot: false, workspace: false },
    createdAt: updated.length === 0 ? 0 : Math.min(...updated),
  }
}

const mcpTransportOf = (definition: LegacyMcpDefinition): McpServerTransport => {
  const transport = definition.transport
  if (transport.kind === "http") return { kind: "http", url: transport.url }
  return {
    kind: "stdio",
    command: transport.command,
    args: [...transport.args],
    ...(transport.cwd === undefined ? {} : { cwd: transport.cwd }),
    env: { ...transport.env },
    accountEnv: [...transport.accountEnv],
    ...(transport.setup === undefined ? {} : { setup: transport.setup }),
  }
}

const mcpAuthOf = (definition: LegacyMcpDefinition): McpServerAuth => {
  if (definition.auth.kind === "none") return { kind: "none" }
  if (definition.auth.kind === "oauth") {
    return { kind: "oauth", scopes: [...definition.auth.scopes] }
  }
  return {
    kind: "header",
    header:
      definition.auth.header.kind === "bearer"
        ? { kind: "bearer" }
        : { kind: "header", name: definition.auth.header.name },
  }
}

const mcpPinnedToolOf = (tool: LegacyMcpDefinition["tools"][number]): McpPinnedTool => {
  const base = {
    mcpName: tool.mcpName,
    description: tool.description,
    inputSchema: tool.inputSchema as McpToolSchema,
    ...(tool.annotations === undefined
      ? {}
      : { annotations: tool.annotations as McpToolAnnotations }),
  }
  if (tool.unusable !== undefined) return { ...base, unusable: tool.unusable }
  const name = tool.name ?? mcpToolName(tool.mcpName)
  const permission = mcpToolPermission(
    {
      name: tool.mcpName,
      description: tool.description,
      inputSchema: tool.inputSchema as McpToolSchema,
      ...(tool.annotations === undefined
        ? {}
        : { annotations: tool.annotations as McpToolAnnotations }),
    } satisfies McpServerTool,
    tool.permission,
  )
  return { ...base, name, permission }
}

export function mcpImportedEntry(server: LegacyMcpServerRecord): ImportedEntry {
  const definition = server.definition
  const transport = mcpTransportOf(definition)
  const auth = mcpAuthOf(definition)
  const input: McpServerInput = {
    id: definition.id,
    name: definition.name,
    transport,
    auth,
    sessions: { bot: definition.sessions },
  }
  const state: McpSourceState = {
    config: { id: definition.id, transport, auth },
    phase: definition.state,
    tools: definition.tools.map(mcpPinnedToolOf),
    ...(server.oauth === undefined ? {} : { oauth: server.oauth as McpOAuthDiscovery }),
  }
  return {
    source: { id: "mcp", input },
    state,
    scope: { kind: "global" },
    base: { ...baseValues },
    initially: { bot: false, workspace: false },
    createdAt: server.updatedAt,
  }
}

export async function connectionImportOf(
  record: LegacyCurrentConnectionRecord,
  read: ReadCredential | undefined,
): Promise<CredentialRead<ImportedConnection>> {
  const base = {
    id: record.id,
    provider: record.provider,
    services: [...record.services],
    label: record.label,
    account: {
      subject: record.account.subject,
      ...(record.account.email === undefined ? {} : { email: record.account.email }),
      ...(record.account.displayName === undefined ? {} : { name: record.account.displayName }),
    },
    status: record.status,
    ...(record.statusReason === undefined ? {} : { statusReason: record.statusReason }),
    createdAt: record.createdAt,
    authorizedAt: record.authorizedAt,
  }
  switch (record.authority.kind) {
    case "oauth": {
      if (read === undefined) {
        return { ok: false, reason: "the credential store is not ready" }
      }
      const grant = await readLegacyGrant(read, record.id)
      if (!grant.ok) return grant
      return {
        ok: true,
        value: {
          ...base,
          method: "oauth",
          issuer: record.authority.issuer,
          grantedScopes: [...record.authority.grantedScopes],
          grant: grant.value satisfies ConnectionGrantSecret,
        },
      }
    }
    case "managed":
      return {
        ok: true,
        value: { ...base, method: "managed", reference: record.authority.reference },
      }
    case "credential": {
      if (read === undefined) {
        return { ok: false, reason: "the credential store is not ready" }
      }
      const secrets = await readLegacyCredentialSecrets(read, record.id)
      if (!secrets.ok) return secrets
      return {
        ok: true,
        value: {
          ...base,
          method: "credential",
          server: record.authority.server,
          parameters: { ...record.authority.parameters },
          secrets: { ...secrets.value },
        },
      }
    }
    case "secret": {
      if (read === undefined) {
        return { ok: false, reason: "the credential store is not ready" }
      }
      const secrets = await readLegacySecretValues(read, record.id)
      if (!secrets.ok) return secrets
      return {
        ok: true,
        value: { ...base, method: "secret", secrets: { ...secrets.value } },
      }
    }
  }
}

export async function clientImportOf(
  record: LegacyClientRecord,
  read: ReadCredential,
): Promise<CredentialRead<ImportedClient>> {
  const secret = await readLegacyClientSecret(read, record.provider)
  if (!secret.ok) return secret
  return {
    ok: true,
    value: {
      provider: record.provider,
      clientId: record.clientId,
      ...(record.authMethod === undefined ? {} : { authMethod: record.authMethod }),
      ...(secret.value === undefined ? {} : { clientSecret: secret.value }),
      updatedAt: record.updatedAt,
    },
  }
}

export function policyImportOf(record: LegacySenderPolicyRecord): SenderPolicy {
  const rules: SenderRule[] = record.rules.map((rule) => ({
    match: { kind: rule.match.kind, value: rule.match.value },
    verdict: rule.verdict,
    decidedAt: rule.decidedAt,
    origin:
      rule.origin.kind === "web"
        ? { surface: "web" }
        : {
            surface: rule.origin.channelId,
            who: rule.origin.person,
            place: rule.origin.channelName,
          },
  }))
  return { unknown: record.unknown, rules }
}

const subjectSettingsOf = (
  snapshot: LegacySnapshot,
  subject: LegacySubject,
  connectorId: string,
): LegacySettingsRecord | LegacyWorkspaceSettingsRecord | undefined =>
  subject.kind === "bot"
    ? snapshot.settings.find(
        (record) => record.botId === subject.id && record.connectorId === connectorId,
      )
    : snapshot.workspaceSettings.find(
        (record) => record.workspaceId === subject.id && record.connectorId === connectorId,
      )

const subjectPermissionsOf = (
  snapshot: LegacySnapshot,
  subject: LegacySubject,
  connectorId: string,
): readonly (LegacyPermissionRecord | LegacyWorkspacePermissionRecord)[] =>
  subject.kind === "bot"
    ? snapshot.permissions.filter(
        (record) => record.botId === subject.id && record.connectorId === connectorId,
      )
    : snapshot.workspacePermissions.filter(
        (record) => record.workspaceId === subject.id && record.connectorId === connectorId,
      )

const subjectGrantsOf = (snapshot: LegacySnapshot, subject: LegacySubject) =>
  subject.kind === "bot"
    ? snapshot.grants
        .filter((grant) => grant.botId === subject.id)
        .map((grant) => ({ connectionId: grant.connectionId, assignedAt: grant.assignedAt }))
    : snapshot.workspaceGrants
        .filter((grant) => grant.workspaceId === subject.id)
        .map((grant) => ({ connectionId: grant.connectionId, assignedAt: grant.assignedAt }))

export function accountsForConnector(
  snapshot: LegacySnapshot,
  subject: LegacySubject,
  connectorId: string,
  mcp: boolean,
): readonly string[] {
  const provider = mcpProviderIdOf(connectorId)
  return subjectGrantsOf(snapshot, subject)
    .map((grant, index) => ({ ...grant, index }))
    .filter((grant) => {
      const connection = snapshot.connections.find((record) => record.id === grant.connectionId)
      if (connection === undefined) return false
      return mcp
        ? connection.services.includes(connectorId) || connection.provider === provider
        : connection.services.includes(connectorId)
    })
    .sort((left, right) => left.assignedAt - right.assignedAt || left.index - right.index)
    .map((grant) => grant.connectionId)
}

export function overrideOf(
  snapshot: LegacySnapshot,
  subject: LegacySubject,
  connectorId: string,
  mcp: boolean,
): TargetOverride {
  const settings = subjectSettingsOf(snapshot, subject, connectorId)
  const permissions: Record<string, ToolPermissionOverride> = {}
  for (const record of subjectPermissionsOf(snapshot, subject, connectorId)) {
    const current = permissions[record.tool] ?? {}
    if (record.connectionId === undefined) {
      permissions[record.tool] = { ...current, permission: record.permission }
    } else {
      permissions[record.tool] = {
        ...current,
        accounts: { ...current.accounts, [record.connectionId]: record.permission },
      }
    }
  }
  const accounts = accountsForConnector(snapshot, subject, connectorId, mcp)
  return {
    ...(settings?.enabled === true ? { enabled: true } : {}),
    ...(settings === undefined ? {} : { settings: settings.values }),
    ...(Object.keys(permissions).length === 0 ? {} : { permissions }),
    ...(accounts.length === 0 ? {} : { accounts }),
  }
}

export const overrideIsEmpty = (override: TargetOverride): boolean =>
  override.enabled === undefined &&
  override.settings === undefined &&
  override.permissions === undefined &&
  override.accounts === undefined
