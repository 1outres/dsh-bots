import type { ConnectionGrantSecret } from "@loutres/dsh-connectors/contract"
import { z } from "zod"
import type { ReadCredential } from "../tables"

const grantSchema = z.object({
  version: z.literal(1),
  refreshToken: z.string().min(1),
  scopes: z.array(z.string()),
  subject: z.string().min(1),
  email: z.string().optional(),
})

const clientSecretSchema = z.object({
  version: z.literal(1),
  clientSecret: z.string(),
})

const secretsSchema = z.object({
  version: z.literal(1),
  secrets: z.record(z.string(), z.string()),
})

export type CredentialRead<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly reason: string }

const connectionKey = (connectionId: string) => `bot-core/connection-${connectionId}`
const clientKey = (provider: string) => `bot-core/oauth-client-${provider}`
const credentialKey = (connectionId: string) => `bot-core/credential-${connectionId}`
const secretKey = (connectionId: string) => `bot-core/secret-${connectionId}`

const refuse = <T>(reason: string): CredentialRead<T> => ({ ok: false, reason })

const payloadOf = (
  record: { readonly kind: string; readonly payload?: unknown } | undefined,
  schema: z.ZodType,
):
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly reason: string } => {
  if (record === undefined) return refuse("its stored credentials are missing")
  if (record.kind !== "grant") return refuse("its stored credentials are not a grant")
  const parsed = schema.safeParse(record.payload)
  if (!parsed.success) return refuse("its stored credentials are not valid")
  return { ok: true, value: parsed.data }
}

export async function readLegacyGrant(
  read: ReadCredential,
  connectionId: string,
): Promise<CredentialRead<ConnectionGrantSecret>> {
  const record = await read(connectionKey(connectionId))
  const parsed = payloadOf(record, grantSchema)
  if (!parsed.ok) return parsed
  const value = parsed.value as z.infer<typeof grantSchema>
  return {
    ok: true,
    value: {
      version: 1,
      refreshToken: value.refreshToken,
      scopes: [...value.scopes],
      subject: value.subject,
      ...(value.email === undefined ? {} : { email: value.email }),
    },
  }
}

export async function readLegacyClientSecret(
  read: ReadCredential,
  provider: string,
): Promise<CredentialRead<string | undefined>> {
  const record = await read(clientKey(provider))
  if (record === undefined) return { ok: true, value: undefined }
  const parsed = payloadOf(record, clientSecretSchema)
  if (!parsed.ok) return parsed
  return { ok: true, value: (parsed.value as z.infer<typeof clientSecretSchema>).clientSecret }
}

export async function readLegacyCredentialSecrets(
  read: ReadCredential,
  connectionId: string,
): Promise<CredentialRead<Readonly<Record<string, string>>>> {
  const record = await read(credentialKey(connectionId))
  const parsed = payloadOf(record, secretsSchema)
  if (!parsed.ok) return parsed
  return { ok: true, value: { ...(parsed.value as z.infer<typeof secretsSchema>).secrets } }
}

export async function readLegacySecretValues(
  read: ReadCredential,
  connectionId: string,
): Promise<CredentialRead<Readonly<Record<string, string>>>> {
  const record = await read(secretKey(connectionId))
  if (record === undefined) return { ok: true, value: {} }
  const parsed = payloadOf(record, secretsSchema)
  if (!parsed.ok) return parsed
  return { ok: true, value: { ...(parsed.value as z.infer<typeof secretsSchema>).secrets } }
}
