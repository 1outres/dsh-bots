import { z } from "zod"
import {
  CONNECTION_STATUSES,
  CREDENTIAL_FIELD_KEY,
  MAX_CREDENTIAL_FIELD_LENGTH,
  MAX_CREDENTIAL_SERVER_LENGTH,
} from "../../shared/connections"
import type { ConnectorJson, ConnectorText } from "../../shared/connectors"
import { isNormalServer } from "./credential-server"

const time = z.number().int().nonnegative()

const statusReasonSchema = z.strictObject({ en: z.string(), ja: z.string().optional() })

const storedStatusReasonSchema = z.union([z.string(), statusReasonSchema])

const scopesSchema = z.array(z.string().min(1))

export const MAX_REFERENCE_LENGTH = 2048

export const referenceSchema = z
  .json()
  .refine((value) => JSON.stringify(value).length <= MAX_REFERENCE_LENGTH, {
    message: `a reference is at most ${MAX_REFERENCE_LENGTH} characters of JSON`,
  })

const authoritySchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("oauth"),
    issuer: z.string().min(1),
    grantedScopes: scopesSchema,
  }),
  z.strictObject({ kind: z.literal("managed"), reference: referenceSchema }),
  z.strictObject({
    kind: z.literal("credential"),
    server: z
      .string()
      .min(1)
      .max(MAX_CREDENTIAL_SERVER_LENGTH)
      .refine(isNormalServer, { message: "the server is not an http(s) URL in its normal form" }),
    parameters: z.record(
      z.string().regex(CREDENTIAL_FIELD_KEY),
      z.string().max(MAX_CREDENTIAL_FIELD_LENGTH),
    ),
  }),
  z.strictObject({ kind: z.literal("secret") }),
])

const sharedFields = {
  id: z.string().min(1),
  provider: z.string().min(1),
  services: z.array(z.string().min(1)),
  label: z.string().min(1),
  account: z.strictObject({
    subject: z.string().min(1),
    email: z.string().optional(),
    displayName: z.string().optional(),
  }),
  status: z.enum(CONNECTION_STATUSES),
  statusReason: storedStatusReasonSchema.optional(),
  createdAt: time,
  authorizedAt: time,
}

const currentRecordSchema = z.strictObject({ ...sharedFields, authority: authoritySchema })

const firstVersionRecordSchema = z.strictObject({
  ...sharedFields,
  grantedScopes: scopesSchema,
  issuer: z.string().min(1),
})

export const connectionRecordSchema = z.union([currentRecordSchema, firstVersionRecordSchema])

type CurrentShape = z.infer<typeof currentRecordSchema>

export type ConnectionAuthority =
  | Extract<CurrentShape["authority"], { kind: "oauth" }>
  | { readonly kind: "managed"; readonly reference: ConnectorJson }
  | {
      readonly kind: "credential"
      readonly server: string
      readonly parameters: Readonly<Record<string, string>>
    }
  | { readonly kind: "secret" }

export type ConnectionRecord = Omit<CurrentShape, "authority" | "statusReason"> & {
  readonly authority: ConnectionAuthority
  readonly statusReason?: ConnectorText
}

export type FirstVersionConnectionRecord = z.infer<typeof firstVersionRecordSchema>

export type StoredConnectionRecord =
  | (Omit<ConnectionRecord, "statusReason"> & { readonly statusReason?: StoredStatusReason })
  | FirstVersionConnectionRecord

type StoredStatusReason = z.infer<typeof storedStatusReasonSchema>

export function isFirstVersion(
  record: StoredConnectionRecord,
): record is FirstVersionConnectionRecord {
  return !("authority" in record)
}

const statusReasonOf = (reason: StoredStatusReason): ConnectorText =>
  typeof reason === "string" ? { en: reason } : reason

function withStatusReason<T extends { readonly statusReason?: StoredStatusReason }>(
  record: T,
): Omit<T, "statusReason"> & { readonly statusReason?: ConnectorText } {
  const { statusReason, ...rest } = record
  return statusReason === undefined ? rest : { ...rest, statusReason: statusReasonOf(statusReason) }
}

export function currentConnectionRecord(record: StoredConnectionRecord): ConnectionRecord {
  if (!isFirstVersion(record)) return withStatusReason(record)
  const { issuer, grantedScopes, ...rest } = withStatusReason(record)
  return { ...rest, authority: { kind: "oauth", issuer, grantedScopes } }
}

export const grantRecordSchema = z.object({
  botId: z.string().min(1),
  connectionId: z.string().min(1),
  assignedAt: time,
})

export type GrantRecord = z.infer<typeof grantRecordSchema>

export function grantRecordKey(subjectId: string, connectionId: string): string {
  return `${subjectId}:${connectionId}`
}

export const workspaceConnectionGrantRecordSchema = z.object({
  workspaceId: z.string().min(1),
  connectionId: z.string().min(1),
  assignedAt: time,
})

export type WorkspaceConnectionGrantRecord = z.infer<typeof workspaceConnectionGrantRecordSchema>

export const clientRecordSchema = z.object({
  provider: z.string().min(1),
  clientId: z.string().min(1),
  authMethod: z.enum(["none", "client_secret_post", "client_secret_basic"]).optional(),
  updatedAt: time,
})

export type ClientRecord = z.infer<typeof clientRecordSchema>

export const removalRecordSchema = z.strictObject({
  connectionId: z.string().min(1),
  provider: z.string().min(1),
  subject: z.string().min(1),
  reference: referenceSchema,
  label: z.string().min(1),
  email: z.string().optional(),
  since: time,
  problem: z.string().optional(),
})

export type RemovalRecord = Omit<z.infer<typeof removalRecordSchema>, "reference"> & {
  readonly reference: ConnectorJson
}

export const CONNECTIONS_DOMAIN = {
  name: "dsh_bot_connections",
  version: 4,
  compatibleVersions: [1, 2, 3],
  invalidRecords: "backup-and-skip",
  tables: {
    connections: { valueSchema: connectionRecordSchema },
    grants: { valueSchema: grantRecordSchema },
    clients: { valueSchema: clientRecordSchema },
    removals: { valueSchema: removalRecordSchema },
    workspace_grants: { valueSchema: workspaceConnectionGrantRecordSchema },
  },
} as const
