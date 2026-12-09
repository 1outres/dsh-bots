import { constants, createPrivateKey, privateDecrypt } from "node:crypto"
import type { RsaOaepEncString } from "./enc-string"

export function decryptRsaOaep(encrypted: RsaOaepEncString, privateKeyDer: Uint8Array): Uint8Array {
  const der = Buffer.from(privateKeyDer)
  const ciphertext = Buffer.from(encrypted.ciphertext)
  try {
    let privateKey: ReturnType<typeof createPrivateKey>
    try {
      privateKey = createPrivateKey({ key: der, format: "der", type: "pkcs8" })
    } finally {
      der.fill(0)
    }
    let opened: Buffer
    try {
      opened = privateDecrypt(
        { key: privateKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha1" },
        ciphertext,
      )
    } catch {
      throw new Error("the wrapped key could not be opened")
    }
    const key = new Uint8Array(opened.length)
    key.set(opened)
    opened.fill(0)
    return key
  } finally {
    ciphertext.fill(0)
  }
}
