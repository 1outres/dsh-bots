import { constants, createPrivateKey, privateDecrypt } from "node:crypto"
import { decryptType2, splitEncString, stretchMasterKey } from "./crypto.mjs"

export function userKeyFromToken(token, masterKey) {
  const stretched = stretchMasterKey(masterKey)
  return decryptType2(token.Key, stretched.enc, stretched.mac)
}

export function privateKeyDer(token, userKey) {
  return decryptType2(token.PrivateKey, userKey.subarray(0, 32), userKey.subarray(32))
}

export function organizationKeys(profile, userPrivateKeyDer) {
  const key = createPrivateKey({ key: userPrivateKeyDer, format: "der", type: "pkcs8" })
  const result = new Map()
  for (const organization of profile.organizations ?? []) {
    const [type, payload] = splitEncString(organization.key)
    if (type !== 4) throw new Error(`organization key has type ${type}`)
    const raw = privateDecrypt(
      { key, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha1" },
      Buffer.from(payload, "base64"),
    )
    result.set(organization.id, raw)
  }
  return result
}

export function vaultKey({ cipher, userKey, organizations }) {
  const base = cipher.organizationId ? organizations.get(cipher.organizationId) : userKey
  if (!base) throw new Error(`no vault key for ${cipher.id}`)
  if (!cipher.key) return base
  return decryptType2(cipher.key, base.subarray(0, 32), base.subarray(32))
}

export function decryptField(encString, key) {
  if (encString == null) return null
  const [type] = splitEncString(encString)
  if (type !== 2) throw new Error(`field has enc type ${type}`)
  return decryptType2(encString, key.subarray(0, 32), key.subarray(32)).toString("utf8")
}
