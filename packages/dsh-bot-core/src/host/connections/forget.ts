import type { CredentialSecretRecords, SecretValueRecords } from "./credential-records"
import type { ConnectionRecord } from "./domain"
import type { ConnectionStore } from "./store"
import type { ConnectionTokens } from "./tokens"
import type { ConnectionVault } from "./vault"

export interface ConnectionForgetDeps {
  readonly store: Pick<ConnectionStore, "list" | "remove">
  readonly credentialRecords: Pick<CredentialSecretRecords, "remove">
  readonly secretRecords: Pick<SecretValueRecords, "remove">
  readonly tokens: Pick<ConnectionTokens, "forget">
  readonly vault: Pick<ConnectionVault, "removeGrant">
  readonly senders: { forget(connectionId: string): Promise<void> }
}

export interface ConnectionForget {
  provider(providerId: string): Promise<void>
}

const managedProblem = (record: ConnectionRecord) =>
  `the account of connection "${record.id}" lives with ${record.provider}; remove it there first`

export function createConnectionForget(deps: ConnectionForgetDeps): ConnectionForget {
  return {
    async provider(providerId) {
      const records = deps.store.list().filter((record) => record.provider === providerId)
      const managed = records.find((record) => record.authority.kind === "managed")
      if (managed !== undefined) throw new Error(managedProblem(managed))
      for (const record of records) {
        const authority = record.authority
        if (authority.kind === "credential") {
          await deps.credentialRecords.remove(record.id)
        } else if (authority.kind === "secret") {
          await deps.secretRecords.remove(record.id)
        } else if (authority.kind === "oauth") {
          deps.tokens.forget(record.id)
          await deps.vault.removeGrant(record.id)
        }
        await deps.store.remove(record.id)
        await deps.senders.forget(record.id)
      }
    },
  }
}
