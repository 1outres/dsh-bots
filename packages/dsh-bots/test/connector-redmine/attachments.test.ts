import { describe, expect, it } from "vitest"
import { redmineConnector } from "../../src/connector-redmine/host/connector"
import { outputOf, redmineSetup, run } from "./support/setup"

const WORKSPACE = "/home/bot/workspace"

describe("uploading a file", () => {
  it("sends the file as bytes and returns the token with its name, type and size", async () => {
    const setup = await redmineSetup()
    await setup.ready()
    const data = new Uint8Array([1, 2, 3, 4])
    setup.environment.files.set(`${WORKSPACE}/report.pdf`, data)
    const reply = outputOf(await run(setup, "upload_file", { path: "report.pdf" }))
    expect(reply.text).toMatch(
      /^Uploaded report\.pdf \(4 B, application\/pdf\)\. Token token-[0-9a-f]+\. The token works for one day\.$/,
    )
    expect(reply.data).toMatchObject({
      filename: "report.pdf",
      contentType: "application/pdf",
      size: 4,
    })
    const token = (reply.data as { token: string }).token
    expect(setup.fake.uploads.get(token)?.filename).toBe("report.pdf")
    const sent = setup.fake.calls("/uploads.json")[0]
    expect(sent?.query).toEqual({
      filename: "report.pdf",
      content_type: "application/pdf",
    })
    expect(sent?.headers["content-type"]).toBe("application/octet-stream")
    expect(sent?.body).toEqual(Buffer.from(data))
  })

  it("takes the name and type from the arguments", async () => {
    const setup = await redmineSetup()
    await setup.ready()
    setup.environment.files.set(`${WORKSPACE}/blob`, new Uint8Array([9]))
    const reply = outputOf(
      await run(setup, "upload_file", {
        path: "blob",
        name: "notes.txt",
        content_type: "text/plain",
      }),
    )
    expect(reply.data).toMatchObject({ filename: "notes.txt", contentType: "text/plain" })
    expect(setup.fake.calls("/uploads.json")[0]?.query).toEqual({
      filename: "notes.txt",
      content_type: "text/plain",
    })
  })

  it("shows the file, the name and the type in the card of a Workspace session", () => {
    const connector = redmineConnector({ maxUploadBytes: 5_242_880, maxDownloadBytes: 20_971_520 })
    const upload = connector.tools.find((tool) => tool.name === "upload_file")
    expect(upload?.preview?.({ path: "reports/q1.pdf" }, undefined)).toMatchObject({
      fields: [
        { label: "File", value: "reports/q1.pdf" },
        { label: "Name", value: "q1.pdf" },
        { label: "Type", value: "application/pdf" },
      ],
    })
    expect(
      upload?.preview?.(
        { path: "reports/q1.pdf", name: "report.txt", content_type: "text/plain" },
        undefined,
      ),
    ).toMatchObject({
      fields: [
        { label: "File", value: "reports/q1.pdf" },
        { label: "Name", value: "report.txt" },
        { label: "Type", value: "text/plain" },
      ],
    })
  })

  it("refuses a file above uploads.maxBytes without sending it", async () => {
    const setup = await redmineSetup({ maxUploadBytes: 3 })
    await setup.ready()
    setup.environment.files.set(`${WORKSPACE}/big.bin`, new Uint8Array([1, 2, 3, 4]))
    await expect(run(setup, "upload_file", { path: "big.bin" })).rejects.toThrow(
      "big.bin is larger than 3 bytes",
    )
    expect(setup.fake.calls("/uploads.json")).toEqual([])
  })

  it("shows the sentences of Redmine's 422 when the server's limit is smaller", async () => {
    const setup = await redmineSetup()
    await setup.ready()
    setup.fake.state.maxAttachmentBytes = 2
    setup.environment.files.set(`${WORKSPACE}/big.bin`, new Uint8Array([1, 2, 3]))
    await expect(run(setup, "upload_file", { path: "big.bin" })).rejects.toThrow(
      "Redmine: File is too large",
    )
  })

  it("turns away an upload whose body is not octet-stream, and says so", async () => {
    const setup = await redmineSetup()
    await setup.ready()
    setup.fake.fail("/uploads.json", { status: 406 }, "POST")
    setup.environment.files.set(`${WORKSPACE}/notes.txt`, new Uint8Array([1]))
    await expect(run(setup, "upload_file", { path: "notes.txt" })).rejects.toThrow(
      "Redmine answered HTTP 406 without JSON it could read.",
    )
  })

  it("makes the fake refuse an upload with another content type", async () => {
    const setup = await redmineSetup()
    await setup.ready()
    const response = await fetch(`${setup.fake.url}/uploads.json?filename=a.txt`, {
      method: "POST",
      headers: {
        "x-redmine-api-key": "0123456789abcdef0123456789abcdef01234567",
        "content-type": "application/json",
      },
      body: "{}",
    })
    expect(response.status).toBe(406)
  })
})

describe("saving an attachment", () => {
  it("saves the file by its id and gives its size and type", async () => {
    const setup = await redmineSetup()
    await setup.ready()
    const reply = outputOf(
      await run(setup, "get_attachment", { attachment: "10", path: "screen.png" }),
    )
    expect(reply.text).toBe("Saved 1.2 KiB (image/png) to /home/bot/workspace/screen.png.")
    expect(reply.data).toEqual({
      path: `${WORKSPACE}/screen.png`,
      bytes: 1234,
      contentType: "image/png",
    })
    expect(setup.environment.files.get(`${WORKSPACE}/screen.png`)).toEqual(
      new Uint8Array(1234).fill(65),
    )
  })

  it("accepts a download link or an attachment link", async () => {
    const setup = await redmineSetup()
    await setup.ready()
    const byDownload = outputOf(
      await run(setup, "get_attachment", {
        attachment: "https://redmine.example.com/attachments/download/10/screen.png",
        path: "a.png",
      }),
    )
    expect(byDownload.data).toMatchObject({ bytes: 1234 })
    const byPage = outputOf(
      await run(setup, "get_attachment", {
        attachment: "https://redmine.example.com/attachments/10",
        path: "b.png",
      }),
    )
    expect(byPage.data).toMatchObject({ bytes: 1234 })
  })

  it("says what is not an attachment id or link", async () => {
    const setup = await redmineSetup()
    await setup.ready()
    await expect(
      run(setup, "get_attachment", { attachment: "the screenshot", path: "a.png" }),
    ).rejects.toThrow("the screenshot is not an attachment id or an /attachments/<id> link")
  })

  it("writes null in the data when Redmine has no type for the file", async () => {
    const setup = await redmineSetup()
    await setup.ready()
    const attachment = setup.fake.addAttachment({
      filename: "blob.bin",
      data: new Uint8Array([1, 2, 3]),
      contentType: "",
    })
    const reply = outputOf(
      await run(setup, "get_attachment", { attachment: String(attachment.id), path: "blob.bin" }),
    )
    expect(reply.text).toBe("Saved 3 B (unknown type) to /home/bot/workspace/blob.bin.")
    expect(reply.data).toMatchObject({ path: `${WORKSPACE}/blob.bin`, contentType: null })
  })

  it("refuses an attachment above downloads.maxBytes before downloading it", async () => {
    const setup = await redmineSetup({ maxDownloadBytes: 1000 })
    await setup.ready()
    await expect(
      run(setup, "get_attachment", { attachment: "10", path: "screen.png" }),
    ).rejects.toThrow("screen.png is 1234 bytes, larger than 1000 bytes; it was not saved.")
    expect(setup.fake.calls("/attachments/download/10")).toEqual([])
    expect(setup.environment.files.get(`${WORKSPACE}/screen.png`)).toBeUndefined()
  })

  it("does not save a file that Redmine cut at downloads.maxBytes", async () => {
    const setup = await redmineSetup({ maxDownloadBytes: 100 })
    await setup.ready()
    const attachment = setup.fake.addAttachment({
      filename: "grew.bin",
      data: new Uint8Array(1234),
      contentType: "application/octet-stream",
    })
    attachment.filesize = 10
    await expect(
      run(setup, "get_attachment", { attachment: String(attachment.id), path: "grew.bin" }),
    ).rejects.toThrow("grew.bin is larger than 100 bytes; it was not saved.")
    expect(setup.environment.files.get(`${WORKSPACE}/grew.bin`)).toBeUndefined()
  })
})
