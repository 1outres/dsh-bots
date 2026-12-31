import type { BotEnvironmentImageRelease, ImageProblem } from "@loutres/dsh-bot-core"
import { EXIT_IMAGE_TAG, EXIT_MANIFEST_SHA256, IMAGE_TAG, MANIFEST_SHA256 } from "./release-env"

export const RELEASE_REPOSITORY = "1outres/dsh-bots"

export interface ManagedImage {
  readonly what: string
  readonly tag: string
  readonly manifestSha256: string
  readonly build: string
  readonly managedBy: string
}

export const BASE_IMAGE: ManagedImage = {
  what: "base image",
  tag: IMAGE_TAG,
  manifestSha256: MANIFEST_SHA256,
  build: "infra/vm/build-base-image.sh",
  managedBy: "manageImage",
}

export const EXIT_IMAGE: ManagedImage = {
  what: "exit image",
  tag: EXIT_IMAGE_TAG,
  manifestSha256: EXIT_MANIFEST_SHA256,
  build: "infra/vm/build-exit-image.sh",
  managedBy: "manageExitImage",
}

export interface ReleaseOverride {
  readonly baseUrl: string
  readonly manifestSha256: string
}

export type ReleaseChoice =
  | { readonly ok: true; readonly release: BotEnvironmentImageRelease }
  | { readonly ok: false; readonly problem: ImageProblem }

const SHA256 = /^[0-9a-f]{64}$/

export function releaseOf(image: ManagedImage, override: ReleaseOverride): ReleaseChoice {
  const { baseUrl, manifestSha256 } = override
  if ((baseUrl === "") !== (manifestSha256 === "")) {
    return {
      ok: false,
      problem: {
        code: "release-unset",
        message: "imageBaseUrl and imageManifestSha256 must be set together",
        fix: "set both (a mirror of a release and its manifest.txt's sha256), or neither",
      },
    }
  }
  if (baseUrl !== "") {
    if (!SHA256.test(manifestSha256) || !/^https?:\/\//.test(baseUrl)) {
      return {
        ok: false,
        problem: {
          code: "release-unset",
          message: `imageBaseUrl "${baseUrl}" is not an http(s) URL or imageManifestSha256 is not a sha256`,
          fix: "set imageBaseUrl to the URL manifest.txt is under and imageManifestSha256 to its sha256",
        },
      }
    }
    return {
      ok: true,
      release: { tag: image.tag, manifestSha256, baseUrl: baseUrl.replace(/\/+$/, "") },
    }
  }
  if (image.tag === "" || !SHA256.test(image.manifestSha256)) {
    return {
      ok: false,
      problem: {
        code: "release-unset",
        message: `this version of dsh-bots names no published ${image.what}`,
        fix: `build one with ${image.build} and turn ${image.managedBy} off, or set the URL and the manifest's sha256 of a mirror`,
      },
    }
  }
  return {
    ok: true,
    release: {
      tag: image.tag,
      manifestSha256: image.manifestSha256,
      baseUrl: `https://github.com/${RELEASE_REPOSITORY}/releases/download/${image.tag}`,
    },
  }
}
