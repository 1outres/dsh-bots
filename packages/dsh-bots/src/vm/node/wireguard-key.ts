import { createPrivateKey, createPublicKey } from "node:crypto"
import type { PrivateKey } from "../host/exit/private-key"

const X25519_PRIVATE = Buffer.from("302e020100300506032b656e04220420", "hex")
const KEY_BYTES = 32

export function publicKeyOf(key: PrivateKey): string {
  return key.use((text) => {
    const privateKey = createPrivateKey({
      key: Buffer.concat([X25519_PRIVATE, Buffer.from(text, "base64")]),
      format: "der",
      type: "pkcs8",
    })
    return createPublicKey(privateKey)
      .export({ format: "der", type: "spki" })
      .subarray(-KEY_BYTES)
      .toString("base64")
  })
}
