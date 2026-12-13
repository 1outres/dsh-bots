import { decryptAesCbc } from "../crypto/aes-cbc"
import { parseAesCbcEncString, parseRsaOaepEncString } from "../crypto/enc-string"
import { stretchMasterKey } from "../crypto/kdf"
import { decryptRsaOaep } from "../crypto/rsa"
import type { CipherRecord, ProfileRecord } from "./read"

export interface Keyring {
  canOpen(cipher: CipherRecord): boolean
  itemKey(cipher: CipherRecord): Uint8Array
  wipe(): void
}

const SYMMETRIC_BYTES = 64

export function openKeyring(profile: ProfileRecord, masterKey: Uint8Array): Keyring {
  const owned: Uint8Array[] = []
  let wiped = false
  const stretched = stretchMasterKey(masterKey)
  let userKey: Uint8Array
  try {
    userKey = decryptAesCbc(parseAesCbcEncString(profile.key), stretched)
  } finally {
    stretched.fill(0)
  }
  if (userKey.length !== SYMMETRIC_BYTES) {
    userKey.fill(0)
    throw new Error("the user key of this account is not 64 bytes")
  }
  owned.push(userKey)
  const organizationKeys = new Map<string, Uint8Array>()
  const keyedOrganizations = profile.organizations.filter(
    (organization) => organization.key !== undefined,
  )
  try {
    if (keyedOrganizations.length > 0 && profile.privateKey !== undefined) {
      const privateKeyDer = decryptAesCbc(parseAesCbcEncString(profile.privateKey), userKey)
      owned.push(privateKeyDer)
      for (const organization of keyedOrganizations) {
        if (organization.key === undefined) continue
        const key = decryptRsaOaep(parseRsaOaepEncString(organization.key), privateKeyDer)
        if (key.length !== SYMMETRIC_BYTES) {
          key.fill(0)
          throw new Error("an organization key of this account is not 64 bytes")
        }
        owned.push(key)
        organizationKeys.set(organization.id, key)
      }
    }
  } catch (error) {
    for (const key of owned) key.fill(0)
    throw error
  }
  const scopeOf = (cipher: CipherRecord): Uint8Array | undefined =>
    cipher.organizationId === undefined ? userKey : organizationKeys.get(cipher.organizationId)
  return {
    canOpen(cipher) {
      return !wiped && scopeOf(cipher) !== undefined
    },
    itemKey(cipher) {
      if (wiped) throw new Error("the session is closed")
      const scope = scopeOf(cipher)
      if (scope === undefined) {
        throw new Error("this item belongs to an organization this account cannot open")
      }
      if (cipher.key === undefined) return scope
      const key = decryptAesCbc(parseAesCbcEncString(cipher.key), scope)
      if (key.length !== SYMMETRIC_BYTES) {
        key.fill(0)
        throw new Error("an item key of this account is not 64 bytes")
      }
      owned.push(key)
      return key
    },
    wipe() {
      if (wiped) return
      wiped = true
      for (const key of owned) key.fill(0)
      owned.length = 0
    },
  }
}
