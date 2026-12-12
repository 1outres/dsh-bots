import type { VaultItemField, VaultItemSummary } from "@loutres/dsh-bot-core"
import { decryptAesCbc } from "../crypto/aes-cbc"
import { parseAesCbcEncString } from "../crypto/enc-string"
import { passkeyShape } from "../passkey/passkey"
import { uriChecksumMatches } from "./checksum"
import { PERSONAL_VAULT_ID, PERSONAL_VAULT_NAME } from "./ids"
import type { Keyring } from "./keyring"
import type { CipherRecord, LoginRecord, ProfileRecord, UriRecord } from "./read"
import { textValue } from "./text"

const LOGIN_TYPE = 1
const REPROMPT_ON = 1

export function organizationNames(profile: ProfileRecord): ReadonlyMap<string, string> {
  return new Map(profile.organizations.map((organization) => [organization.id, organization.name]))
}

export function vaultIdOf(cipher: CipherRecord): string {
  return cipher.organizationId ?? PERSONAL_VAULT_ID
}

export function isUsable(cipher: CipherRecord): boolean {
  return (
    cipher.type === LOGIN_TYPE &&
    cipher.deletedDate === undefined &&
    cipher.reprompt !== REPROMPT_ON &&
    cipher.login !== undefined
  )
}

function websitesOf(uris: readonly UriRecord[], key: Uint8Array): string[] {
  const websites: string[] = []
  const seen = new Set<string>()
  for (const entry of uris) {
    if (entry.uriChecksum === undefined) continue
    const uri = textValue(entry.uri, key)
    const checksum = decryptAesCbc(parseAesCbcEncString(entry.uriChecksum), key)
    if (!uriChecksumMatches(uri, checksum)) continue
    if (seen.has(uri)) continue
    seen.add(uri)
    websites.push(uri)
  }
  return websites
}

function fieldsOf(login: LoginRecord, cipher: CipherRecord, key: Uint8Array): VaultItemField[] {
  const fields: VaultItemField[] = []
  if (login.username !== undefined) {
    fields.push({ id: "username", kind: "username", label: "Username" })
  }
  fields.push({ id: "password", kind: "password", label: "Password" })
  if (login.totp !== undefined) fields.push({ id: "totp", kind: "otp", label: "One-time code" })
  if (passkeyShape(cipher, key) !== undefined) {
    fields.push({ id: "passkey", kind: "passkey", label: "Passkey" })
  }
  return fields
}

function updatedAtOf(cipher: CipherRecord): number | undefined {
  if (cipher.revisionDate === undefined) return undefined
  const time = Date.parse(cipher.revisionDate)
  return Number.isFinite(time) ? time : undefined
}

export function summaryOf(
  cipher: CipherRecord,
  keyring: Keyring,
  names: ReadonlyMap<string, string>,
): VaultItemSummary | undefined {
  const login = cipher.login
  if (!isUsable(cipher) || login === undefined || !keyring.canOpen(cipher)) return undefined
  try {
    const key = keyring.itemKey(cipher)
    const username = login.username === undefined ? undefined : textValue(login.username, key)
    const vaultId = vaultIdOf(cipher)
    const vaultName =
      cipher.organizationId === undefined ? PERSONAL_VAULT_NAME : names.get(cipher.organizationId)
    if (vaultName === undefined) return undefined
    return {
      vaultId,
      vaultName,
      itemId: cipher.id,
      title: textValue(cipher.name, key),
      websites: websitesOf(login.uris, key),
      username,
      fields: fieldsOf(login, cipher, key),
      updatedAt: updatedAtOf(cipher),
    }
  } catch {
    return undefined
  }
}

export function summariesOf(
  ciphers: readonly CipherRecord[],
  keyring: Keyring,
  names: ReadonlyMap<string, string>,
): VaultItemSummary[] {
  const summaries: VaultItemSummary[] = []
  for (const cipher of ciphers) {
    const summary = summaryOf(cipher, keyring, names)
    if (summary !== undefined) summaries.push(summary)
  }
  return summaries
}
