import { decryptAesCbc } from "../crypto/aes-cbc"
import { parseAesCbcEncString } from "../crypto/enc-string"
import { metadataText } from "./metadata"

export function textValue(encrypted: string, key: Uint8Array): string {
  return metadataText(decryptAesCbc(parseAesCbcEncString(encrypted), key))
}
