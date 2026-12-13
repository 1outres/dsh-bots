import type { Download } from "./download"
import type { SigningKey } from "./release"
import { verifySignature } from "./signature"

export const BRIDGE_FEED_URL = "https://proton.me/download/bridge/linux/x86/v1/version.json"

const MAX_FEED_BYTES = 4 * 1024 * 1024
const MAX_SIGNATURE_BYTES = 64 * 1024

export interface FeedQuery {
  readonly feedUrl: string
  readonly signingKey: SigningKey
  readonly version: string
  readonly archive: string
}

export interface FeedEntry {
  readonly category: string
  readonly rollout: number
  readonly sha512: string
}

type Raw = Readonly<Record<string, unknown>>

const record = (value: unknown): Raw =>
  typeof value === "object" && value !== null ? (value as Raw) : {}
const list = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : [])

export async function readFeedEntry(
  query: FeedQuery,
  download: Download,
  signal: AbortSignal,
): Promise<FeedEntry> {
  const signature = await download(`${query.feedUrl}.sig`, MAX_SIGNATURE_BYTES, signal)
  const feed = await download(query.feedUrl, MAX_FEED_BYTES, signal)
  await verifySignature(feed, signature, query.signingKey)
  const releases = list(record(JSON.parse(new TextDecoder().decode(feed))).Releases)
  for (const release of releases.map(record)) {
    if (release.Version !== query.version) continue
    const file = list(release.File)
      .map(record)
      .find(
        (each) =>
          each.Identifier === "package" &&
          typeof each.Url === "string" &&
          each.Url.endsWith(`/${query.archive}`),
      )
    if (file === undefined) continue
    return {
      category: typeof release.CategoryName === "string" ? release.CategoryName : "",
      rollout: typeof release.RolloutProportion === "number" ? release.RolloutProportion : 0,
      sha512: typeof file.Sha512CheckSum === "string" ? file.Sha512CheckSum : "",
    }
  }
  throw new Error(
    `the release feed of Proton Mail Bridge does not list ${query.version} with ${query.archive}`,
  )
}
