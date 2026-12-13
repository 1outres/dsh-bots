import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { createDownload, httpsOnly } from "../../src/connector-proton/host/bridge/download"
import { createBridgeInstaller } from "../../src/connector-proton/host/bridge/install"
import type { BridgeRelease } from "../../src/connector-proton/host/bridge/release"
import {
  type DownloadServer,
  downloadServer,
  loopbackHttp,
  publishBridge,
  type TestSigner,
  testLater,
  testSigner,
} from "./support/distribution"

const binary = new TextEncoder().encode("#!/bin/sh\necho fake bridge\n")
const never = () => new AbortController().signal
const download = createDownload({
  allowed: loopbackHttp,
  later: testLater,
  connectMs: 2000,
  idleMs: 2000,
})

let root: string
let directory: string
let server: DownloadServer
let signer: TestSigner

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "proton-install-"))
  directory = join(root, "data")
  server = await downloadServer()
  signer = await testSigner()
})
afterEach(async () => {
  await server.close()
  rmSync(root, { recursive: true, force: true })
})

const mode = (path: string) => statSync(path).mode & 0o777
const binaryPath = (version = "9.9.9") => join(directory, "bridge", version, "bridge")

function installer(release: BridgeRelease) {
  const steps: string[] = []
  const installing = createBridgeInstaller({
    release,
    directory,
    download,
    uid: process.getuid?.() ?? 0,
  })
  return {
    steps,
    install: () => installing.install((step) => steps.push(step), never()),
  }
}

describe("the Bridge installer", () => {
  it("downloads, checks the signature and the hashes, and installs bridge in private directories", async () => {
    const { release } = await publishBridge(server, signer, binary)
    const { install, steps } = installer(release)
    expect(await install()).toBe(binaryPath())
    expect(readFileSync(binaryPath())).toEqual(Buffer.from(binary))
    expect(mode(binaryPath())).toBe(0o700)
    for (const path of [directory, join(directory, "bridge"), join(directory, "bridge", "9.9.9")]) {
      expect(mode(path)).toBe(0o700)
    }
    expect(server.requests).toEqual([
      "bridge_9.9.9_linux_update.tgz.sig",
      "bridge_9.9.9_linux_update.tgz",
    ])
    expect(steps).toEqual([
      "Checking Proton Mail Bridge 9.9.9",
      "Downloading Proton Mail Bridge 9.9.9",
      "Checking the signature of Proton Mail Bridge 9.9.9",
      "Installing Proton Mail Bridge 9.9.9",
    ])
  })

  it("uses an installed bridge that matches without downloading again", async () => {
    const { release } = await publishBridge(server, signer, binary)
    await installer(release).install()
    server.requests.length = 0
    const again = installer(release)
    expect(await again.install()).toBe(binaryPath())
    expect(server.requests).toEqual([])
    expect(again.steps).toEqual(["Checking Proton Mail Bridge 9.9.9"])
  })

  it("replaces an installed bridge that was changed", async () => {
    const { release } = await publishBridge(server, signer, binary)
    await installer(release).install()
    writeFileSync(binaryPath(), "changed")
    expect(await installer(release).install()).toBe(binaryPath())
    expect(readFileSync(binaryPath())).toEqual(Buffer.from(binary))
  })

  it("refuses an archive whose signature does not match and installs nothing", async () => {
    const { release } = await publishBridge(server, signer, binary)
    const other = await testSigner()
    server.serve(`${release.archive}.sig`, await other.sign(new TextEncoder().encode("other")))
    await expect(installer(release).install()).rejects.toThrow(
      "the OpenPGP signature does not match Proton's pinned key",
    )
    expect(existsSync(binaryPath())).toBe(false)
  })

  it("refuses a signed archive that does not match its pinned SHA-256", async () => {
    const { release } = await publishBridge(server, signer, binary)
    const pinned = { ...release, archiveSha256: "0".repeat(64) }
    await expect(installer(pinned).install()).rejects.toThrow(
      "the downloaded Proton Mail Bridge 9.9.9 does not match its pinned SHA-256, so it is not used",
    )
    expect(existsSync(binaryPath())).toBe(false)
  })

  it("refuses a bridge inside the archive that does not match its pinned SHA-256", async () => {
    const { release } = await publishBridge(server, signer, binary)
    const pinned = { ...release, binarySha256: "0".repeat(64) }
    await expect(installer(pinned).install()).rejects.toThrow(
      "the bridge in Proton Mail Bridge 9.9.9 does not match its pinned SHA-256, so it is not used",
    )
    expect(existsSync(binaryPath())).toBe(false)
  })

  it("says why when the download is missing", async () => {
    const { release } = await publishBridge(server, signer, binary)
    const missing = { ...release, archive: "bridge_0.0.0_linux_update.tgz" }
    await expect(installer(missing).install()).rejects.toThrow("the download answered HTTP 404")
  })

  it("removes temporary files a crash left behind and other versions, also when bridge is installed", async () => {
    const { release } = await publishBridge(server, signer, binary)
    await installer(release).install()
    const leftover = join(directory, "bridge", "9.9.9", ".bridge-crashed")
    writeFileSync(leftover, "half a bridge")
    mkdirSync(join(directory, "bridge", "1.0.0"))
    await installer(release).install()
    expect(existsSync(leftover)).toBe(false)
    expect(existsSync(join(directory, "bridge", "1.0.0"))).toBe(false)
  })

  it("checks the installed bridge again before each start", async () => {
    const { release } = await publishBridge(server, signer, binary)
    const installing = createBridgeInstaller({
      release,
      directory,
      download,
      uid: process.getuid?.() ?? 0,
    })
    const path = await installing.install(() => {}, never())
    await expect(installing.verify(path)).resolves.toBeUndefined()
    writeFileSync(path, "changed")
    await expect(installing.verify(path)).rejects.toThrow(
      "the installed bridge no longer matches its pinned SHA-256",
    )
  })

  it("removes the other versions it installed before", async () => {
    const old = await publishBridge(server, signer, binary, "9.9.8")
    await installer(old.release).install()
    const { release } = await publishBridge(server, signer, binary)
    await installer(release).install()
    expect(existsSync(binaryPath("9.9.8"))).toBe(false)
    expect(existsSync(binaryPath())).toBe(true)
  })

  it("refuses a data directory that is a link", async () => {
    const { release } = await publishBridge(server, signer, binary)
    mkdirSync(join(root, "elsewhere"))
    const { symlinkSync } = await import("node:fs")
    symlinkSync(join(root, "elsewhere"), directory)
    await expect(installer(release).install()).rejects.toThrow("is not a directory")
  })
})

describe("downloading", () => {
  it("refuses plain http unless the policy allows it", async () => {
    const strict = createDownload({
      allowed: httpsOnly,
      later: testLater,
      connectMs: 100,
      idleMs: 100,
    })
    await expect(strict("http://127.0.0.1:1/bridge.tgz", 10, never())).rejects.toThrow(
      "Proton Mail Bridge is downloaded over https only",
    )
    expect(httpsOnly(new URL("https://proton.me/download/bridge/x"))).toBe(true)
    expect(httpsOnly(new URL("http://proton.me/download/bridge/x"))).toBe(false)
  })

  it("refuses a redirect", async () => {
    server.serve("real", new Uint8Array(4))
    server.redirect("moved", `${server.base}real`)
    await expect(download(`${server.base}moved`, 10, never())).rejects.toThrow()
  })

  it("gives up when the server sends no answer, or stops sending", async () => {
    const quick = createDownload({
      allowed: loopbackHttp,
      later: testLater,
      connectMs: 200,
      idleMs: 200,
    })
    server.stall("silent", "headers")
    await expect(quick(`${server.base}silent`, 10_000, never())).rejects.toThrow(
      "the download did not answer in time",
    )
    server.stall("slow", "body")
    await expect(quick(`${server.base}slow`, 10_000, never())).rejects.toThrow(
      "the download stopped sending data",
    )
  })

  it("refuses a download that says it is larger than the cap", async () => {
    server.claim("huge", 1_000_000)
    await expect(download(`${server.base}huge`, 10, never())).rejects.toThrow(
      "the download is larger than expected",
    )
  })

  it("refuses a download larger than expected", async () => {
    server.serve("big", new Uint8Array(100))
    await expect(download(`${server.base}big`, 10, never())).rejects.toThrow(
      "the download is larger than expected",
    )
  })
})
