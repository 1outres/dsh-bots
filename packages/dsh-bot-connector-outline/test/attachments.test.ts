import { describe, expect, it } from "vitest"
import { ANN, ANN_KEY } from "./support/fake-outline"
import { outlineSetup, run } from "./support/setup"

const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3])
const dataOf = (reply: { readonly data: unknown }) =>
  (reply.data as { readonly result: Record<string, never> }).result

describe("uploading attachments", () => {
  it("uploads a workspace file to local storage without the key and returns its markdown", async () => {
    const setup = await outlineSetup({ storage: "local" })
    await setup.ready()
    const draft = setup.fake.addDocument({ title: "Draft", createdById: ANN.id })
    setup.environment.files.set("/home/bot/workspace/shots/screen.png", png)
    const reply = await run(setup, "upload_attachment", {
      path: "shots/screen.png",
      document_id: draft.id,
    })
    expect(setup.fake.bodyOf("attachments.create")).toEqual({
      name: "screen.png",
      size: png.byteLength,
      contentType: "image/png",
      documentId: draft.id,
    })
    const [attachment] = [...setup.fake.attachments.values()]
    expect(attachment?.stored).toEqual(png)
    expect(setup.uploads).toEqual([
      { url: `${setup.fake.url}/api/files.create`, method: "POST", headers: {} },
    ])
    const upload = setup.fake.seen.find((request) => request.path === "/api/files.create")
    expect(upload?.headers.authorization).toBeUndefined()
    expect(JSON.stringify(upload?.headers)).not.toContain(ANN_KEY)
    const markdown = `![screen.png](/api/attachments.redirect?id=${attachment?.id})`
    expect(reply.text).toContain(markdown)
    expect(dataOf(reply)).toMatchObject({ attachment: { id: attachment?.id, markdown } })
  })

  it("posts the form to S3 with the file last and writes a file link for other types", async () => {
    const setup = await outlineSetup({ storage: "s3-post" })
    await setup.ready()
    const report = new TextEncoder().encode("numbers")
    setup.environment.files.set("/home/bot/workspace/report.csv", report)
    const reply = await run(setup, "upload_attachment", { path: "report.csv", name: "Q3.csv" })
    const [attachment] = [...setup.fake.attachments.values()]
    expect(attachment).toMatchObject({ name: "Q3.csv", contentType: "text/csv", stored: report })
    expect(setup.uploads[0]?.url).toBe(`${setup.fake.url}/s3/bucket`)
    expect(dataOf(reply)).toMatchObject({
      attachment: { markdown: `[Q3.csv 7](/api/attachments.redirect?id=${attachment?.id})` },
    })
  })

  it("puts the bytes with exactly the headers Outline signed", async () => {
    const setup = await outlineSetup({ storage: "s3-put" })
    await setup.ready()
    setup.environment.files.set("/tmp/a.png", png)
    await run(setup, "upload_attachment", { path: "/tmp/a.png" })
    const [attachment] = [...setup.fake.attachments.values()]
    expect(attachment?.stored).toEqual(png)
    expect(setup.uploads[0]).toMatchObject({
      method: "PUT",
      headers: {
        "Content-Type": "image/png",
        "Content-Length": String(png.byteLength),
        "Content-Disposition": 'attachment; filename="a.png"',
        "Cache-Control": "max-age=31557600",
      },
    })
  })

  it("refuses a file larger than the upload limit before asking Outline", async () => {
    const setup = await outlineSetup({ maxUploadBytes: 8 })
    await setup.ready()
    setup.environment.files.set("/home/bot/workspace/big.png", png)
    await expect(run(setup, "upload_attachment", { path: "big.png" })).rejects.toThrow(
      "is larger than 8 bytes",
    )
    expect(setup.fake.calls("attachments.create")).toEqual([])
  })

  it("passes on Outline's own size refusal", async () => {
    const setup = await outlineSetup()
    await setup.ready()
    setup.fake.state.maxUploadSize = 4
    setup.environment.files.set("/home/bot/workspace/a.png", png)
    await expect(run(setup, "upload_attachment", { path: "a.png" })).rejects.toThrow(
      "Outline: Sorry, this file is too large – the maximum size is 1 MB (validation_error)",
    )
    expect(setup.uploads).toEqual([])
  })
})
