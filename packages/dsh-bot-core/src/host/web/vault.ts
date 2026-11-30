import {
  type CredentialRecords,
  readSecrets,
  secretRecordKey,
  writeSecrets,
} from "../secret-record"
import type { OperationLock } from "../storage/lifetime"

export interface WebSecretVault {
  read(backendId: string): Promise<Readonly<Record<string, string>>>
  change(
    backendId: string,
    key: string,
    value: string | undefined,
  ): Promise<Readonly<Record<string, string>>>
}

export function webVaultKey(backendId: string): string {
  return secretRecordKey(`web-${backendId}`)
}

export function createWebSecretVault(
  records: CredentialRecords,
  lock: OperationLock,
): WebSecretVault {
  return {
    read: (backendId) => readSecrets(records, webVaultKey(backendId)),
    change: (backendId, key, value) =>
      lock.run(async () => {
        const recordKey = webVaultKey(backendId)
        const { [key]: _old, ...rest } = await readSecrets(records, recordKey)
        const next = value === undefined ? rest : { ...rest, [key]: value }
        await writeSecrets(records, recordKey, next)
        return next
      }),
  }
}
