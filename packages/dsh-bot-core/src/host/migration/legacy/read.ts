import type { z } from "zod"
import type { ReadTable } from "../tables"
import {
  currentLegacyConnection,
  type LegacyActionRecord,
  type LegacyClientRecord,
  type LegacyCurrentConnectionRecord,
  type LegacyEventRecord,
  type LegacyGrantRecord,
  type LegacyMcpServerRecord,
  type LegacyPermissionRecord,
  type LegacyRemovalRecord,
  type LegacySenderInquiryRecord,
  type LegacySenderPolicyRecord,
  type LegacySettingsRecord,
  type LegacyStoredConnectionRecord,
  type LegacyWorkspaceGrantRecord,
  type LegacyWorkspacePermissionRecord,
  type LegacyWorkspaceSettingsRecord,
  legacyActionSchema,
  legacyClientSchema,
  legacyConnectionSchema,
  legacyEventSchema,
  legacyGrantSchema,
  legacyMcpServerSchema,
  legacyPermissionSchema,
  legacyRemovalSchema,
  legacySenderInquirySchema,
  legacySenderPolicySchema,
  legacySettingsSchema,
  legacyWorkspaceGrantSchema,
  legacyWorkspacePermissionSchema,
  legacyWorkspaceSettingsSchema,
} from "./domains"

export interface LegacySnapshot {
  readonly connections: readonly LegacyCurrentConnectionRecord[]
  readonly grants: readonly LegacyGrantRecord[]
  readonly workspaceGrants: readonly LegacyWorkspaceGrantRecord[]
  readonly clients: readonly LegacyClientRecord[]
  readonly removals: readonly LegacyRemovalRecord[]
  readonly actions: readonly LegacyActionRecord[]
  readonly permissions: readonly LegacyPermissionRecord[]
  readonly workspacePermissions: readonly LegacyWorkspacePermissionRecord[]
  readonly settings: readonly LegacySettingsRecord[]
  readonly workspaceSettings: readonly LegacyWorkspaceSettingsRecord[]
  readonly senderPolicies: readonly LegacySenderPolicyRecord[]
  readonly senderInquiries: readonly LegacySenderInquiryRecord[]
  readonly events: readonly LegacyEventRecord[]
}

export interface LegacyTableSet {
  readonly connections: ReadTable
  readonly grants: ReadTable
  readonly workspaceGrants: ReadTable
  readonly clients: ReadTable
  readonly removals: ReadTable
  readonly actions: ReadTable
  readonly permissions: ReadTable
  readonly workspacePermissions: ReadTable
  readonly settings: ReadTable
  readonly workspaceSettings: ReadTable
  readonly senderPolicies: ReadTable
  readonly senderInquiries: ReadTable
  readonly events: ReadTable
}

const recordsOf = <T>(table: ReadTable, schema: z.ZodType<T>, name: string): T[] => {
  const list: T[] = []
  for (const [key, value] of table.entries()) {
    const parsed = schema.safeParse(value)
    if (!parsed.success) {
      throw new Error(`the legacy ${name} record "${key}" is not valid`)
    }
    list.push(parsed.data)
  }
  return list
}

export async function readLegacySnapshot(tables: LegacyTableSet): Promise<LegacySnapshot> {
  const connections = recordsOf(tables.connections, legacyConnectionSchema, "connection").map(
    (record: LegacyStoredConnectionRecord) => currentLegacyConnection(record),
  )
  return {
    connections,
    grants: recordsOf(tables.grants, legacyGrantSchema, "grant"),
    workspaceGrants: recordsOf(
      tables.workspaceGrants,
      legacyWorkspaceGrantSchema,
      "workspace grant",
    ),
    clients: recordsOf(tables.clients, legacyClientSchema, "OAuth client"),
    removals: recordsOf(tables.removals, legacyRemovalSchema, "removal"),
    actions: recordsOf(tables.actions, legacyActionSchema, "action"),
    permissions: recordsOf(tables.permissions, legacyPermissionSchema, "permission"),
    workspacePermissions: recordsOf(
      tables.workspacePermissions,
      legacyWorkspacePermissionSchema,
      "workspace permission",
    ),
    settings: recordsOf(tables.settings, legacySettingsSchema, "settings"),
    workspaceSettings: recordsOf(
      tables.workspaceSettings,
      legacyWorkspaceSettingsSchema,
      "workspace settings",
    ),
    senderPolicies: recordsOf(tables.senderPolicies, legacySenderPolicySchema, "sender policy"),
    senderInquiries: recordsOf(tables.senderInquiries, legacySenderInquirySchema, "sender inquiry"),
    events: recordsOf(tables.events, legacyEventSchema, "event"),
  }
}

export async function readLegacyMcpServers(
  table: ReadTable,
): Promise<Map<string, LegacyMcpServerRecord>> {
  const servers = new Map<string, LegacyMcpServerRecord>()
  for (const [key, value] of table.entries()) {
    const parsed = legacyMcpServerSchema.safeParse(value)
    if (!parsed.success) throw new Error(`the legacy MCP server record "${key}" is not valid`)
    servers.set(parsed.data.definition.id, parsed.data)
  }
  return servers
}
