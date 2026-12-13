import { createHash } from "node:crypto"
import { describe, expect, it } from "vitest"
import {
  loadApproved,
  MAX_ATTACHMENT_BYTES,
  mimeTypeOf,
  readFiles,
  sha256Of,
} from "../../src/mail/model/attachments"
import { memoryEnvironment } from "./support/environment"

describe("attachments", () => {
  it("read files of the bot's environment with their sha256", async () => {
    const environment = memoryEnvironment()
    environment.files.set("/home/bot/workspace/a.pdf", new Uint8Array([1, 2]))
    environment.files.set("/tmp/b.bin", new Uint8Array([3]))
    const loaded = await readFiles(environment, ["a.pdf", "/tmp/b.bin"])
    expect(loaded.map((item) => item.fact)).toEqual([
      {
        source: { kind: "file", path: "/home/bot/workspace/a.pdf" },
        filename: "a.pdf",
        mimeType: "application/pdf",
        size: 2,
        sha256: createHash("sha256")
          .update(new Uint8Array([1, 2]))
          .digest("hex"),
      },
      {
        source: { kind: "file", path: "/tmp/b.bin" },
        filename: "b.bin",
        mimeType: "application/octet-stream",
        size: 1,
        sha256: sha256Of(new Uint8Array([3])),
      },
    ])
    expect(mimeTypeOf("x.DOCX")).toContain("wordprocessingml")
    expect(MAX_ATTACHMENT_BYTES).toBe(20 * 1024 * 1024)
  })

  it("load approved attachments only when their bytes did not change", async () => {
    const fact = {
      source: { kind: "file" as const, path: "/w/a" },
      filename: "a",
      mimeType: "text/plain",
      size: 3,
      sha256: sha256Of(new TextEncoder().encode("one")),
    }
    await expect(
      loadApproved([fact], async () => new TextEncoder().encode("one")),
    ).resolves.toEqual([
      { filename: "a", mimeType: "text/plain", data: new TextEncoder().encode("one") },
    ])
    await expect(loadApproved([fact], async () => new TextEncoder().encode("two"))).rejects.toThrow(
      "a changed since it was shown for approval, so nothing was sent",
    )
  })
})
