import { createHash } from "node:crypto"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { createDownload } from "../../src/connector-proton/host/bridge/download"
import { readFeedEntry } from "../../src/connector-proton/host/bridge/feed"
import { measureRelease } from "../../src/connector-proton/host/bridge/pins"
import { bridgeArchiveName } from "../../src/connector-proton/host/bridge/release"
import {
  type DownloadServer,
  downloadServer,
  loopbackHttp,
  publishBridge,
  testLater,
  testSigner,
} from "./support/distribution"

let server: DownloadServer
beforeEach(async () => {
  server = await downloadServer()
})
afterEach(() => server.close())

const never = () => new AbortController().signal
const download = createDownload({
  allowed: loopbackHttp,
  later: testLater,
  connectMs: 5000,
  idleMs: 5000,
})

describe("measuring a new Bridge release", () => {
  it("checks the signature and prints the pins of the archive and of bridge", async () => {
    const signer = await testSigner()
    const binary = new TextEncoder().encode("new bridge")
    const { release, archive } = await publishBridge(server, signer, binary, "9.9.10")
    const measured = await measureRelease(
      {
        version: "9.9.10",
        downloadBase: server.base,
        archive: bridgeArchiveName("9.9.10"),
        signingKey: signer.key,
      },
      download,
      never(),
    )
    expect(measured).toEqual({
      version: "9.9.10",
      archive: "bridge_9.9.10_linux_update.tgz",
      archiveSha256: release.archiveSha256,
      archiveSha512: createHash("sha512").update(archive).digest("hex"),
      binarySha256: release.binarySha256,
      binaryBytes: binary.length,
    })
  })

  it("refuses a release whose signature does not match the pinned key", async () => {
    const signer = await testSigner()
    const other = await testSigner()
    await publishBridge(server, other, new TextEncoder().encode("x"), "9.9.10")
    await expect(
      measureRelease(
        {
          version: "9.9.10",
          downloadBase: server.base,
          archive: bridgeArchiveName("9.9.10"),
          signingKey: signer.key,
        },
        download,
        never(),
      ),
    ).rejects.toThrow("the OpenPGP signature does not match Proton's pinned key")
  })
})

describe("the signed release feed", () => {
  const feed = (sha512: string) =>
    JSON.stringify({
      Releases: [
        {
          CategoryName: "EarlyAccess",
          Version: "9.9.11",
          RolloutProportion: 0.1,
          File: [
            {
              Url: `${server.base}bridge_9.9.11_linux_update.tgz`,
              Sha512CheckSum: "",
              Identifier: "package",
            },
          ],
        },
        {
          CategoryName: "Stable",
          Version: "9.9.10",
          RolloutProportion: 1,
          File: [
            { Url: `${server.base}x.deb`, Sha512CheckSum: "aa", Identifier: "installer" },
            {
              Url: `${server.base}bridge_9.9.10_linux_update.tgz`,
              Sha512CheckSum: sha512,
              Identifier: "package",
            },
          ],
        },
      ],
    })

  it("reads the entry of a version after checking the feed's signature", async () => {
    const signer = await testSigner()
    const text = new TextEncoder().encode(feed("abc"))
    server.serve("linux/x86/v1/version.json", text)
    server.serve("linux/x86/v1/version.json.sig", await signer.sign(text))
    expect(
      await readFeedEntry(
        {
          feedUrl: `${server.base}linux/x86/v1/version.json`,
          signingKey: signer.key,
          version: "9.9.10",
          archive: "bridge_9.9.10_linux_update.tgz",
        },
        download,
        never(),
      ),
    ).toEqual({ category: "Stable", rollout: 1, sha512: "abc" })
  })

  it("refuses a feed whose signature does not match", async () => {
    const signer = await testSigner()
    const other = await testSigner()
    const text = new TextEncoder().encode(feed("abc"))
    server.serve("linux/x86/v1/version.json", text)
    server.serve("linux/x86/v1/version.json.sig", await other.sign(text))
    await expect(
      readFeedEntry(
        {
          feedUrl: `${server.base}linux/x86/v1/version.json`,
          signingKey: signer.key,
          version: "9.9.10",
          archive: "bridge_9.9.10_linux_update.tgz",
        },
        download,
        never(),
      ),
    ).rejects.toThrow("the OpenPGP signature does not match Proton's pinned key")
  })

  it("says when the feed does not list the version", async () => {
    const signer = await testSigner()
    const text = new TextEncoder().encode(feed("abc"))
    server.serve("linux/x86/v1/version.json", text)
    server.serve("linux/x86/v1/version.json.sig", await signer.sign(text))
    await expect(
      readFeedEntry(
        {
          feedUrl: `${server.base}linux/x86/v1/version.json`,
          signingKey: signer.key,
          version: "1.0.0",
          archive: "bridge_1.0.0_linux_update.tgz",
        },
        download,
        never(),
      ),
    ).rejects.toThrow(
      "the release feed of Proton Mail Bridge does not list 1.0.0 with bridge_1.0.0_linux_update.tgz",
    )
  })
})
