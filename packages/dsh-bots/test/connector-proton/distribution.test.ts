import { gzipSync } from "node:zlib"
import { describe, expect, it } from "vitest"
import { extractEntry } from "../../src/connector-proton/host/bridge/archive"
import {
  archiveUrl,
  BRIDGE_RELEASE,
  BRIDGE_SIGNING_KEY,
  signatureUrl,
} from "../../src/connector-proton/host/bridge/release"
import { verifySignature } from "../../src/connector-proton/host/bridge/signature"
import { paxRecord, sha256, tarOf, testSigner, tgzOf } from "./support/distribution"

const text = (value: string) => new TextEncoder().encode(value)

describe("the pinned Bridge release", () => {
  it("pins version 3.27.2 from Proton over https", () => {
    expect(BRIDGE_RELEASE.version).toBe("3.27.2")
    expect(archiveUrl(BRIDGE_RELEASE)).toBe(
      "https://proton.me/download/bridge/bridge_3.27.2_linux_update.tgz",
    )
    expect(signatureUrl(BRIDGE_RELEASE)).toBe(
      "https://proton.me/download/bridge/bridge_3.27.2_linux_update.tgz.sig",
    )
    expect(BRIDGE_RELEASE.archiveSha256).toBe(
      "0da6c3ff1048a285477cc0e29d010f647e29564645c91c03ce233b075bd3ef79",
    )
    expect(BRIDGE_RELEASE.binarySha256).toBe(
      "e204fd823dd0b9b067ed207a2bd017577cbf8acb41658d2b369964cf48670258",
    )
  })

  it("pins Proton's Bridge signing key by its fingerprint", () => {
    expect(BRIDGE_SIGNING_KEY.fingerprint).toBe("d51e64d3e63edc3eef7864cee2c75d68e6234b07")
    expect(BRIDGE_SIGNING_KEY.armored).toContain("-----BEGIN PGP PUBLIC KEY BLOCK-----")
    expect(BRIDGE_RELEASE.signingKey).toBe(BRIDGE_SIGNING_KEY)
  })
})

describe("the signature check", () => {
  it("accepts data signed by the pinned key", async () => {
    const signer = await testSigner()
    const data = text("the archive")
    await expect(
      verifySignature(data, await signer.sign(data), signer.key),
    ).resolves.toBeUndefined()
  })

  it("refuses changed data", async () => {
    const signer = await testSigner()
    const signature = await signer.sign(text("the archive"))
    await expect(verifySignature(text("the archivf"), signature, signer.key)).rejects.toThrow(
      /signature/,
    )
  })

  it("refuses a signature made by another key", async () => {
    const signer = await testSigner()
    const other = await testSigner()
    const data = text("the archive")
    await expect(verifySignature(data, await other.sign(data), signer.key)).rejects.toThrow(
      /signature/,
    )
  })

  it("refuses a key that does not have the pinned fingerprint", async () => {
    const signer = await testSigner()
    const data = text("the archive")
    const key = { ...signer.key, fingerprint: "0".repeat(40) }
    await expect(verifySignature(data, await signer.sign(data), key)).rejects.toThrow(/fingerprint/)
  })

  it("refuses bytes that are not a signature", async () => {
    const signer = await testSigner()
    await expect(verifySignature(text("data"), text("nope"), signer.key)).rejects.toThrow(
      /signature/,
    )
  })
})

describe("taking one file out of the archive", () => {
  const binary = text("#!/bin/sh\necho bridge\n")

  it("finds ./bridge among the other files", async () => {
    const archive = tgzOf([
      { name: "./", type: "5" },
      { name: "./bridge-gui", data: text("gui") },
      { name: "./bridge", data: binary, mode: 0o755 },
    ])
    expect(sha256(await extractEntry(archive, "bridge", 1024))).toBe(sha256(binary))
  })

  it("reads a name from a pax header", async () => {
    const archive = tgzOf([
      { name: "PaxHeader", type: "x", data: paxRecord("path", "./bridge") },
      { name: "./something-else", data: binary },
    ])
    expect(sha256(await extractEntry(archive, "bridge", 1024))).toBe(sha256(binary))
  })

  it("reads a GNU long name", async () => {
    const long = `./${"d/".repeat(60)}bridge`
    const archive = tgzOf([
      { name: "././@LongLink", type: "L", data: text(`${long}\0`) },
      { name: "./short", data: text("not it") },
      { name: "./bridge", data: binary },
    ])
    expect(sha256(await extractEntry(archive, "bridge", 1024))).toBe(sha256(binary))
  })

  it("refuses an archive with two entries named bridge", async () => {
    const archive = tgzOf([
      { name: "./bridge", data: binary },
      { name: "bridge", data: text("second") },
    ])
    await expect(extractEntry(archive, "bridge", 1024)).rejects.toThrow(
      "the archive has more than one bridge",
    )
  })

  it("skips global pax headers and GNU long link names", async () => {
    const archive = tgzOf([
      { name: "pax_global_header", type: "g", data: paxRecord("comment", "x") },
      { name: "././@LongLink", type: "K", data: text("target\0") },
      { name: "./link", type: "2" },
      { name: "./bridge", data: binary },
    ])
    expect(sha256(await extractEntry(archive, "bridge", 1024))).toBe(sha256(binary))
  })

  it("refuses an archive without the file", async () => {
    await expect(
      extractEntry(tgzOf([{ name: "./other", data: binary }]), "bridge", 1024),
    ).rejects.toThrow("the archive has no bridge")
  })

  it("refuses a link in place of the file", async () => {
    const archive = tgzOf([{ name: "./bridge", type: "2" }])
    await expect(extractEntry(archive, "bridge", 1024)).rejects.toThrow(
      "bridge in the archive is not a regular file",
    )
  })

  it("refuses a file larger than the limit", async () => {
    const archive = tgzOf([{ name: "./bridge", data: new Uint8Array(4096) }])
    await expect(extractEntry(archive, "bridge", 1024)).rejects.toThrow(
      "bridge in the archive is larger than expected",
    )
  })

  it("refuses data that is not gzip", async () => {
    await expect(
      extractEntry(tarOf([{ name: "./bridge", data: binary }]), "bridge", 1024),
    ).rejects.toThrow()
  })

  it("refuses a cut archive", async () => {
    const whole = tarOf([{ name: "./bridge", data: new Uint8Array(900) }])
    const cut = new Uint8Array(gzipSync(whole.subarray(0, 700)))
    await expect(extractEntry(cut, "bridge", 1024)).rejects.toThrow("the archive ends too early")
  })
})
