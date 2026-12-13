import { createDownload, DOWNLOAD_CONNECT_MS, DOWNLOAD_IDLE_MS, httpsOnly } from "./download"
import { BRIDGE_FEED_URL, readFeedEntry } from "./feed"
import { measureRelease } from "./pins"
import { BRIDGE_DOWNLOAD_BASE, BRIDGE_SIGNING_KEY, bridgeArchiveName } from "./release"

export interface BumpDeps {
  later(work: () => void, ms: number): () => void
}

export async function bumpBridge(version: string, deps: BumpDeps): Promise<string> {
  const download = createDownload({
    allowed: httpsOnly,
    later: deps.later,
    connectMs: DOWNLOAD_CONNECT_MS,
    idleMs: DOWNLOAD_IDLE_MS,
  })
  const signal = new AbortController().signal
  const archive = bridgeArchiveName(version)
  const entry = await readFeedEntry(
    { feedUrl: BRIDGE_FEED_URL, signingKey: BRIDGE_SIGNING_KEY, version, archive },
    download,
    signal,
  )
  const measured = await measureRelease(
    {
      version,
      downloadBase: BRIDGE_DOWNLOAD_BASE,
      archive,
      signingKey: BRIDGE_SIGNING_KEY,
    },
    download,
    signal,
  )
  const feedMatches =
    entry.sha512 === ""
      ? "the feed gives no SHA-512"
      : entry.sha512 === measured.archiveSha512
        ? "the SHA-512 matches the feed"
        : "the SHA-512 does NOT match the feed"
  return [
    `The signature of ${measured.archive} matches Proton's pinned key (${BRIDGE_SIGNING_KEY.fingerprint}).`,
    `The signed release feed lists ${version} as ${entry.category} with rollout ${entry.rollout}${entry.category === "Stable" && entry.rollout === 1 ? "" : " (not a full Stable release)"}.`,
    `SHA-512 of the archive: ${measured.archiveSha512} (${feedMatches}).`,
    `bridge is ${measured.binaryBytes} bytes.`,
    "Put these values in BRIDGE_RELEASE (src/host/bridge/release.ts) and in test/distribution.test.ts:",
    `  version: "${measured.version}",`,
    `  archiveSha256: "${measured.archiveSha256}",`,
    `  binarySha256: "${measured.binarySha256}",`,
  ].join("\n")
}
