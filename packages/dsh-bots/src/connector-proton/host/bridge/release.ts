import PROTON_BRIDGE_KEY from "./proton-bridge-key.txt"

export interface SigningKey {
  readonly armored: string
  readonly fingerprint: string
}

export interface BridgeRelease {
  readonly version: string
  readonly downloadBase: string
  readonly archive: string
  readonly archiveSha256: string
  readonly binarySha256: string
  readonly signingKey: SigningKey
}

export const BRIDGE_SIGNING_KEY: SigningKey = {
  armored: PROTON_BRIDGE_KEY,
  fingerprint: "d51e64d3e63edc3eef7864cee2c75d68e6234b07",
}

export const BRIDGE_DOWNLOAD_BASE = "https://proton.me/download/bridge/"

export const bridgeArchiveName = (version: string) => `bridge_${version}_linux_update.tgz`

export const BRIDGE_RELEASE: BridgeRelease = {
  version: "3.27.2",
  downloadBase: BRIDGE_DOWNLOAD_BASE,
  archive: bridgeArchiveName("3.27.2"),
  archiveSha256: "0da6c3ff1048a285477cc0e29d010f647e29564645c91c03ce233b075bd3ef79",
  binarySha256: "e204fd823dd0b9b067ed207a2bd017577cbf8acb41658d2b369964cf48670258",
  signingKey: BRIDGE_SIGNING_KEY,
}

export const BRIDGE_ENTRY = "bridge"

export type ReleaseLocation = Pick<BridgeRelease, "downloadBase" | "archive">

export const archiveUrl = (release: ReleaseLocation) => `${release.downloadBase}${release.archive}`

export const signatureUrl = (release: ReleaseLocation) => `${archiveUrl(release)}.sig`
