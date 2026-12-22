import { afterEach, describe, expect, it, vi } from "vitest"
import type { BotFilesClient } from "../src/client/files"
import { MAX_IMAGE_BYTES } from "../src/client/files/preview"
import { createTimelineImages } from "../src/client/main-view/images"
import { createPresentedImages } from "../src/client/main-view/presented-images"
import type { BotFileBytes, BotFileStat } from "../src/shared/files"

const IMAGE = "/home/bot/workspace/output/yuuhi.png"
const DOCUMENT = "/home/bot/workspace/output/report.pdf"

type Files = Pick<BotFilesClient, "stat" | "readBytes">

interface FilesCalls {
  readonly stat: ReturnType<typeof vi.fn>
  readonly readBytes: ReturnType<typeof vi.fn>
}

const STAT: BotFileStat = { absolutePath: IMAGE, version: "v1", bytes: 3 }

const BYTES: BotFileBytes = {
  absolutePath: IMAGE,
  version: "v1",
  bytes: 3,
  offset: 0,
  base64: "YWJj",
  eof: true,
}

function files(
  overrides: {
    stat?: (sessionId: string, path: string) => Promise<BotFileStat>
    readBytes?: (sessionId: string, path: string) => Promise<BotFileBytes>
  } = {},
): Files & FilesCalls {
  return {
    stat: vi.fn(overrides.stat ?? (async () => STAT)),
    readBytes: vi.fn(overrides.readBytes ?? (async () => BYTES)),
  }
}

function objectUrls() {
  const created: Blob[] = []
  const revoke = vi.fn()
  const create = vi.spyOn(URL, "createObjectURL").mockImplementation((blob: Blob | MediaSource) => {
    created.push(blob as Blob)
    return `blob:${created.length}`
  })
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(revoke)
  return { created, create, revoke }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe("createPresentedImages", () => {
  it("does not read a file that is not an image", async () => {
    const client = files()
    const images = createPresentedImages(client)
    await expect(images.load("m", DOCUMENT)).resolves.toBeUndefined()
    expect(client.stat).not.toHaveBeenCalled()
    expect(client.readBytes).not.toHaveBeenCalled()
  })

  it("reads the bytes of an image and answers an object URL of its type", async () => {
    const urls = objectUrls()
    const client = files()
    const images = createPresentedImages(client)
    await expect(images.load("m", IMAGE)).resolves.toBe("blob:1")
    expect(client.stat).toHaveBeenCalledWith("m", IMAGE)
    expect(client.readBytes).toHaveBeenCalledWith("m", IMAGE)
    expect(urls.create).toHaveBeenCalledTimes(1)
    const blob = urls.created[0]
    expect(blob?.type).toBe("image/png")
    expect(new Uint8Array((await blob?.arrayBuffer()) ?? new ArrayBuffer(0))).toEqual(
      new Uint8Array([97, 98, 99]),
    )
  })

  it("reads the same image only once", async () => {
    objectUrls()
    const client = files()
    const images = createPresentedImages(client)
    const first = images.load("m", IMAGE)
    const second = images.load("m", IMAGE)
    await expect(first).resolves.toBe("blob:1")
    await expect(second).resolves.toBe("blob:1")
    expect(client.stat).toHaveBeenCalledTimes(1)
    expect(client.readBytes).toHaveBeenCalledTimes(1)
    await expect(images.load("m", IMAGE)).resolves.toBe("blob:1")
    expect(client.stat).toHaveBeenCalledTimes(1)
  })

  it("keeps the same path apart for each session", async () => {
    objectUrls()
    const client = files()
    const images = createPresentedImages(client)
    await expect(images.load("first", IMAGE)).resolves.toBe("blob:1")
    await expect(images.load("second", IMAGE)).resolves.toBe("blob:2")
    expect(client.stat).toHaveBeenCalledTimes(2)
  })

  it("reads nothing when the file is larger than an image may be", async () => {
    objectUrls()
    const client = files({
      stat: async () => ({ ...STAT, bytes: MAX_IMAGE_BYTES + 1 }),
    })
    const images = createPresentedImages(client)
    await expect(images.load("m", IMAGE)).resolves.toBeUndefined()
    expect(client.readBytes).not.toHaveBeenCalled()
  })

  it("rejects when the read fails and asks again next time", async () => {
    objectUrls()
    const client = files({
      stat: async () => {
        throw new Error("gone")
      },
    })
    const images = createPresentedImages(client)
    await expect(images.load("m", IMAGE)).rejects.toThrow("gone")
    await expect(images.load("m", IMAGE)).rejects.toThrow("gone")
    expect(client.stat).toHaveBeenCalledTimes(2)
  })

  it("releases the URLs it made when disposed", async () => {
    const urls = objectUrls()
    const images = createPresentedImages(files())
    const url = await images.load("m", IMAGE)
    images.dispose()
    expect(url).toBe("blob:1")
    expect(urls.revoke).toHaveBeenCalledWith("blob:1")
  })

  it("reads nothing once disposed", async () => {
    objectUrls()
    const client = files()
    const images = createPresentedImages(client)
    images.dispose()
    await expect(images.load("m", IMAGE)).resolves.toBeUndefined()
    expect(client.stat).not.toHaveBeenCalled()
  })
})

describe("createTimelineImages", () => {
  it("keeps the same attachment apart for each bot and session", async () => {
    objectUrls()
    const image = vi.fn(async () => ({ mediaType: "image/png", data: "YWJj" }))
    const images = createTimelineImages({ image })
    await expect(images.load("bot1", "s1", "i1")).resolves.toBe("blob:1")
    await expect(images.load("bot1", "s2", "i1")).resolves.toBe("blob:2")
    await expect(images.load("bot2", "s1", "i1")).resolves.toBe("blob:3")
    expect(image).toHaveBeenCalledTimes(3)
  })

  it("reads an image again after a failure", async () => {
    objectUrls()
    const image = vi
      .fn()
      .mockRejectedValueOnce(new Error("Failed to fetch"))
      .mockResolvedValueOnce({ mediaType: "image/png", data: "YWJj" })
    const images = createTimelineImages({ image })
    await expect(images.load("bot1", "s1", "i1")).rejects.toThrow("Failed to fetch")
    await expect(images.load("bot1", "s1", "i1")).resolves.toBe("blob:1")
    expect(image).toHaveBeenCalledTimes(2)
  })
})
