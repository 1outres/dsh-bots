import type { Download } from "./download"
import { archiveUrl, type BridgeRelease, signatureUrl } from "./release"
import { verifySignature } from "./signature"

export const MAX_ARCHIVE_BYTES = 160 * 1024 * 1024
export const MAX_SIGNATURE_BYTES = 64 * 1024
export const MAX_BINARY_BYTES = 128 * 1024 * 1024

export type PublishedRelease = Pick<
  BridgeRelease,
  "version" | "downloadBase" | "archive" | "signingKey"
>

export async function signedArchive(
  release: PublishedRelease,
  download: Download,
  signal: AbortSignal,
  progress: (step: string) => void,
): Promise<Uint8Array> {
  const label = `Proton Mail Bridge ${release.version}`
  progress(`Downloading ${label}`)
  const signature = await download(signatureUrl(release), MAX_SIGNATURE_BYTES, signal)
  const archive = await download(archiveUrl(release), MAX_ARCHIVE_BYTES, signal)
  progress(`Checking the signature of ${label}`)
  await verifySignature(archive, signature, release.signingKey)
  return archive
}
