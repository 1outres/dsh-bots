import { createHash } from "node:crypto"
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"
import { createShellInboxUploader } from "../src/host/operator/inbox"
import { localShellSubprocess } from "./support/local-shell"

const digestOf = (data: Uint8Array) => createHash("sha256").update(data).digest("hex")

describe("the inbox a session fetch writes into", () => {
  let root = ""
  afterEach(async () => {
    if (root !== "") await rm(root, { recursive: true, force: true })
  })

  const setup = async () => {
    root = await mkdtemp(join(tmpdir(), "session-fetch-"))
    let ids = 0
    return {
      uploader: createShellInboxUploader(localShellSubprocess, root, () => {
        ids += 1
        return `id-${ids}`
      }),
      folder: join(root, ".inbox", "sessions", "s1"),
    }
  }

  const signal = () => new AbortController().signal

  it("takes a file in parts, checks its digest and moves it under a free name", async () => {
    const { uploader, folder } = await setup()
    const data = new Uint8Array([0, 255, 10, 13, 27, 7, 1, 2, 3, 4])
    const upload = await uploader.upload(
      { folder, name: "a b.png", bytes: data.byteLength },
      signal(),
    )
    await upload.write(data.slice(0, 4))
    await upload.write(data.slice(4))
    await expect(
      upload.finish({ bytes: data.byteLength, sha256: digestOf(data) }),
    ).resolves.toEqual({ kind: "saved", path: join(folder, "a b.png") })
    expect(new Uint8Array(await readFile(join(folder, "a b.png")))).toEqual(data)
    expect(await readdir(folder)).toEqual(["a b.png"])

    const again = await uploader.upload(
      { folder, name: "a b.png", bytes: data.byteLength },
      signal(),
    )
    await again.write(data)
    await expect(again.finish({ bytes: data.byteLength, sha256: digestOf(data) })).resolves.toEqual(
      { kind: "saved", path: join(folder, "a b (2).png") },
    )
    expect(await readdir(folder)).toEqual(["a b (2).png", "a b.png"])
  })

  it("needs no part for an empty file", async () => {
    const { uploader, folder } = await setup()
    const upload = await uploader.upload({ folder, name: "empty.txt", bytes: 0 }, signal())
    await expect(upload.finish({ bytes: 0, sha256: digestOf(new Uint8Array()) })).resolves.toEqual({
      kind: "saved",
      path: join(folder, "empty.txt"),
    })
    expect((await readFile(join(folder, "empty.txt"))).byteLength).toBe(0)
  })

  it("refuses before any part is written when the inbox has too little free space", async () => {
    const { uploader, folder } = await setup()
    await expect(
      uploader.upload({ folder, name: "big.bin", bytes: 2 ** 50 }, signal()),
    ).rejects.toThrow(/the inbox needs \d+ MiB but only \d+ MiB is free/)
    expect(await readdir(folder)).toEqual([])
  })

  it("keeps no part when the digest of the copy differs", async () => {
    const { uploader, folder } = await setup()
    const data = new Uint8Array([1, 2, 3])
    const upload = await uploader.upload(
      { folder, name: "r.bin", bytes: data.byteLength },
      signal(),
    )
    await upload.write(data)
    await expect(upload.finish({ bytes: 3, sha256: "0".repeat(64) })).resolves.toEqual({
      kind: "mismatch",
      actual: { bytes: 3, sha256: digestOf(data) },
    })
    await upload.discard()
    expect(await readdir(folder)).toEqual([])
  })

  it("removes the part when the transfer is given up", async () => {
    const { uploader, folder } = await setup()
    const upload = await uploader.upload({ folder, name: "r.bin", bytes: 1000 }, signal())
    await upload.write(new Uint8Array([1, 2, 3]))
    await vi.waitFor(async () => {
      const entries = await readdir(folder)
      expect(entries.some((entry) => entry.startsWith(".partial."))).toBe(true)
    })
    await upload.discard()
    await upload.discard()
    expect(await readdir(folder)).toEqual([])
  })

  it("says why the inbox could not be written", async () => {
    const { uploader } = await setup()
    const blocked = join(root, "blocked")
    await writeFile(blocked, "x")
    await expect(
      uploader.upload({ folder: join(blocked, "s1"), name: "r.bin", bytes: 3 }, signal()),
    ).rejects.toThrow(/[Nn]ot a directory/)
  })
})
