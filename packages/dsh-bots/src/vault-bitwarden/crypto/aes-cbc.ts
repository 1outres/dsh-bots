import { createDecipheriv, createHmac, timingSafeEqual } from "node:crypto"
import { copyOut } from "./base64"
import type { AesCbcEncString } from "./enc-string"

const KEY_BYTES = 64
const ENC_BYTES = 32

export class IntegrityError extends Error {}

export function decryptAesCbc(encrypted: AesCbcEncString, key: Uint8Array): Uint8Array {
  if (key.length !== KEY_BYTES) throw new Error("a symmetric key is 64 bytes")
  const mac = createHmac("sha256", key.subarray(ENC_BYTES))
  mac.update(encrypted.iv)
  mac.update(encrypted.ciphertext)
  const digest = mac.digest()
  let valid = false
  try {
    valid = digest.length === encrypted.mac.length && timingSafeEqual(digest, encrypted.mac)
  } finally {
    digest.fill(0)
  }
  if (!valid) throw new IntegrityError("the encrypted value did not pass its integrity check")
  const decipher = createDecipheriv("aes-256-cbc", key.subarray(0, ENC_BYTES), encrypted.iv)
  const first = decipher.update(encrypted.ciphertext)
  const last = decipher.final()
  const plain = new Uint8Array(first.length + last.length)
  plain.set(first)
  plain.set(last, first.length)
  first.fill(0)
  last.fill(0)
  return plain
}

export { copyOut }
