import { describe, expect, it } from "vitest"
import { ANN, ANN_KEY } from "./support/fake-outline"
import { type OutlineSetup, outlineSetup, run } from "./support/setup"

const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3])
const dataOf = (reply: { readonly data: unknown }) =>
  (reply.data as { readonly result: Record<string, never> }).result

async function uploadedToDraft(setup: OutlineSetup) {
  const draft = setup.fake.addDocument({ title: "Draft", createdById: ANN.id })
  setup.environment.files.set("/home/bot/workspace/shots/screen.png", png)
  await run(setup, "upload_attachment", { path: "shots/screen.png", document_id: draft.id })
  const [attachment] = [...setup.fake.attachments.values()]
  if (attachment === undefined) throw new Error("Outline kept no attachment")
  return attachment
}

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
    expect(setup.fetches).toEqual([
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
    expect(setup.fetches[0]?.url).toBe(`${setup.fake.url}/s3/bucket`)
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
    expect(setup.fetches[0]).toMatchObject({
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
    expect(setup.fetches).toEqual([])
  })
})

describe("downloading attachments", () => {
  it("saves a document's attachment from local storage without the key", async () => {
    const setup = await outlineSetup({ storage: "local" })
    await setup.ready()
    const attachment = await uploadedToDraft(setup)
    const reply = await run(setup, "get_attachment", {
      attachment: `/api/attachments.redirect?id=${attachment.id}`,
      path: "notes/screen.png",
    })
    expect(setup.fake.bodyOf("attachments.redirect")).toEqual({ id: attachment.id })
    const [redirect] = setup.fake.calls("attachments.redirect")
    expect(redirect?.headers.authorization).toBe(`Bearer ${ANN_KEY}`)
    expect(setup.environment.files.get("/home/bot/workspace/notes/screen.png")).toEqual(png)
    expect(dataOf(reply)).toMatchObject({
      path: "/home/bot/workspace/notes/screen.png",
      bytes: png.byteLength,
      contentType: "image/png",
    })
    expect(reply.text).toContain("to /home/bot/workspace/notes/screen.png")
    const signed = `${setup.fake.url}/api/files.get?key=${encodeURIComponent(attachment.key)}`
    const [download] = setup.fetches.filter((entry) => entry.method === "GET")
    expect(download).toMatchObject({ url: signed, headers: {} })
  })

  it("saves an attachment from S3 by its id", async () => {
    const setup = await outlineSetup({ storage: "s3-post" })
    await setup.ready()
    const attachment = await uploadedToDraft(setup)
    const reply = await run(setup, "get_attachment", {
      attachment: attachment.id,
      path: "notes/screen.png",
    })
    expect(setup.environment.files.get("/home/bot/workspace/notes/screen.png")).toEqual(png)
    expect(dataOf(reply)).toMatchObject({ bytes: png.byteLength, contentType: "image/png" })
    const [download] = setup.fetches.filter((entry) => entry.method === "GET")
    expect(download?.url).toBe(
      `${setup.fake.url}/s3/get/${attachment.key}?X-Amz-Signature=${attachment.sig}`,
    )
  })

  it("refuses a link that carries no attachment id, before asking Outline", async () => {
    const setup = await outlineSetup()
    await setup.ready()
    await expect(
      run(setup, "get_attachment", {
        attachment: `${setup.fake.url}/api/attachments.redirect`,
        path: "a.png",
      }),
    ).rejects.toThrow("is not an attachment id")
    expect(setup.fake.calls("attachments.redirect")).toEqual([])
  })

  it("refuses an attachment larger than the download limit without saving it", async () => {
    const setup = await outlineSetup({ maxDownloadBytes: 8 })
    await setup.ready()
    const attachment = await uploadedToDraft(setup)
    await expect(
      run(setup, "get_attachment", { attachment: attachment.id, path: "big.png" }),
    ).rejects.toThrow("is larger than 8 bytes")
    expect(setup.environment.files.has("/home/bot/workspace/big.png")).toBe(false)
  })
})
