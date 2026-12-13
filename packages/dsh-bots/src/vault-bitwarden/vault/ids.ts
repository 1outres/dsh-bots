const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const PERSONAL_VAULT_ID = "personal"
export const PERSONAL_VAULT_NAME = "Personal"

export function isUuid(value: string): boolean {
  return UUID.test(value)
}

export function isVaultId(value: string): boolean {
  return value === PERSONAL_VAULT_ID || isUuid(value)
}
