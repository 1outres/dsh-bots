import { SecretBytes } from "../../vault-contract"
import {
  type CredentialRecords,
  readSecrets,
  secretRecordKey,
  writeSecrets,
} from "../secret-record"

export type CredentialSecrets = Readonly<Record<string, SecretBytes>>

export interface CredentialSecretRecords {
  read(connectionId: string): Promise<CredentialSecrets>
  write(connectionId: string, secrets: CredentialSecrets): Promise<void>
  remove(connectionId: string): Promise<void>
}

export const credentialKey = (connectionId: string) => secretRecordKey(`credential-${connectionId}`)

export const secretKey = (connectionId: string) => secretRecordKey(`secret-${connectionId}`)

export type SecretValues = CredentialSecrets

export interface SecretValueRecords {
  read(connectionId: string): Promise<SecretValues>
  write(connectionId: string, values: SecretValues): Promise<void>
  remove(connectionId: string): Promise<void>
}

export function createSecretValueRecords(records: CredentialRecords): SecretValueRecords {
  return {
    async read(connectionId) {
      const stored = await readSecrets(records, secretKey(connectionId))
      const encoder = new TextEncoder()
      return Object.fromEntries(
        Object.entries(stored).map(([key, value]) => [
          key,
          SecretBytes.from(encoder.encode(value)),
        ]),
      )
    },
    async write(connectionId, values) {
      const decoder = new TextDecoder()
      const strings: Record<string, string> = {}
      for (const [key, value] of Object.entries(values)) {
        strings[key] = await value.copy().use((bytes) => decoder.decode(bytes))
      }
      await writeSecrets(records, secretKey(connectionId), strings)
    },
    async remove(connectionId) {
      await records.deleteRecord(secretKey(connectionId))
    },
  }
}

export function wipeSecrets(secrets: CredentialSecrets): void {
  for (const secret of Object.values(secrets)) secret.wipe()
}

export function createCredentialRecords(records: CredentialRecords): CredentialSecretRecords {
  return {
    async read(connectionId) {
      const stored = await readSecrets(records, credentialKey(connectionId))
      if (Object.keys(stored).length === 0)
        throw new Error("the stored key of this account is missing")
      const encoder = new TextEncoder()
      return Object.fromEntries(
        Object.entries(stored).map(([key, value]) => [
          key,
          SecretBytes.from(encoder.encode(value)),
        ]),
      )
    },
    async write(connectionId, secrets) {
      const decoder = new TextDecoder()
      const strings: Record<string, string> = {}
      for (const [key, secret] of Object.entries(secrets)) {
        strings[key] = await secret.copy().use((bytes) => decoder.decode(bytes))
      }
      await writeSecrets(records, credentialKey(connectionId), strings)
    },
    async remove(connectionId) {
      await records.deleteRecord(credentialKey(connectionId))
    },
  }
}
