import { createHash, timingSafeEqual } from "node:crypto"
import { metadataBase64 } from "./metadata"

export function uriChecksumMatches(uri: string, checksum: Uint8Array): boolean {
  const expected = metadataBase64(checksum)
  const digest = createHash("sha256").update(uri, "utf8").digest()
  try {
    return digest.length === expected.length && timingSafeEqual(digest, expected)
  } finally {
    digest.fill(0)
    expected.fill(0)
  }
}
