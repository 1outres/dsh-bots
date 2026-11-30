import { z } from "zod"
import { CONNECTION_STATUSES } from "../../shared/connections"
import type { ConnectorJson } from "../../shared/connectors"

const time = z.number().int().nonnegative()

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
  statusReason: z.string().optional(),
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

export type ConnectionRecord = Omit<CurrentShape, "authority"> & {
  readonly authority: ConnectionAuthority
}

export type FirstVersionConnectionRecord = z.infer<typeof firstVersionRecordSchema>

export type StoredConnectionRecord = ConnectionRecord | FirstVersionConnectionRecord

export function isFirstVersion(
  record: StoredConnectionRecord,
): record is FirstVersionConnectionRecord {
  return !("authority" in record)
}

export function currentConnectionRecord(record: StoredConnectionRecord): ConnectionRecord {
  if (!isFirstVersion(record)) return record
  const { issuer, grantedScopes, ...rest } = record
  return { ...rest, authority: { kind: "oauth", issuer, grantedScopes } }
}

export const grantRecordSchema = z.object({
  botId: z.string().min(1),
  connectionId: z.string().min(1),
  assignedAt: time,
})

export type GrantRecord = z.infer<typeof grantRecordSchema>

export function grantRecordKey(botId: string, connectionId: string): string {
  return `${botId}:${connectionId}`
}

export const clientRecordSchema = z.object({
  provider: z.string().min(1),
  clientId: z.string().min(1),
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
  version: 2,
  compatibleVersions: [1],
  invalidRecords: "backup-and-skip",
  tables: {
    connections: { valueSchema: connectionRecordSchema },
    grants: { valueSchema: grantRecordSchema },
    clients: { valueSchema: clientRecordSchema },
    removals: { valueSchema: removalRecordSchema },
  },
} as const
