import { describe, expect, it } from "vitest"
import { buildMime, headerText, type MimeMessage, mailboxHeader } from "../../src/mail/mime/build"

const message: MimeMessage = {
  from: { name: "Ann", address: "ann@example.com" },
  to: [{ address: "bob@example.com" }],
  cc: [{ name: "山田 太郎", address: "taro@example.jp" }],
  bcc: [{ address: "audit@example.com" }],
  subject: "Q3",
  body: "Hi\nthere",
  inReplyTo: "<m1@example.net>",
  references: ["<m0@example.net>", "<m1@example.net>"],
  attachments: [],
}

const headerOf = (mime: string) => mime.slice(0, mime.indexOf("\r\n\r\n"))

describe("building MIME", () => {
  it("keeps Bcc as a header and lets the server stamp Date and Message-ID when asked to", () => {
    const mime = buildMime(message, { bcc: "header", stamp: { kind: "server" } })
    const header = headerOf(mime)
    expect(header).toContain("Bcc: audit@example.com")
    expect(header).not.toMatch(/^(Date|Message-ID):/m)
    expect(header).toContain("From: Ann <ann@example.com>")
    expect(header).toContain("In-Reply-To: <m1@example.net>")
    expect(header).toContain("References: <m0@example.net>\r\n <m1@example.net>")
    expect(mime).toContain(Buffer.from("Hi\r\nthere").toString("base64"))
  })

  it("leaves Bcc out for the envelope and stamps Date and Message-ID itself", () => {
    const mime = buildMime(message, {
      bcc: "envelope",
      stamp: {
        kind: "client",
        date: Date.UTC(2026, 10, 30, 3, 4, 5),
        messageId: "<n1@example.com>",
      },
    })
    const header = headerOf(mime)
    expect(header).not.toMatch(/^Bcc:/im)
    expect(header).not.toContain("audit@example.com")
    expect(header).toContain("Date: Mon, 30 Nov 2026 03:04:05 +0000")
    expect(header).toContain("Message-ID: <n1@example.com>")
  })

  it("refuses a Message-ID that is not one", () => {
    expect(() =>
      buildMime(message, {
        bcc: "envelope",
        stamp: { kind: "client", date: 0, messageId: "<a b@c>" },
      }),
    ).toThrow("is not a Message-ID")
    expect(() =>
      buildMime({ ...message, inReplyTo: "bad" }, { bcc: "header", stamp: { kind: "server" } }),
    ).toThrow('"bad" is not a Message-ID')
  })

  it("encodes non-ASCII headers and attachments", () => {
    expect(headerText("Hello")).toBe("Hello")
    expect(headerText("四半期")).toBe(`=?UTF-8?B?${Buffer.from("四半期").toString("base64")}?=`)
    expect(mailboxHeader({ name: "Doe, Jane", address: "j@example.com" })).toBe(
      '"Doe, Jane" <j@example.com>',
    )
    const mime = buildMime(
      {
        ...message,
        attachments: [{ filename: "報告.txt", mimeType: "text/plain", data: new Uint8Array([1]) }],
      },
      { bcc: "header", stamp: { kind: "server" } },
    )
    expect(mime).toMatch(/Content-Type: multipart\/mixed; boundary="=_dsh_[0-9a-f]{32}"/)
    expect(mime).toContain("filename*=UTF-8''%E5%A0%B1%E5%91%8A.txt")
    expect(() =>
      buildMime(
        { ...message, attachments: [{ filename: "a", mimeType: "bad", data: new Uint8Array() }] },
        { bcc: "header", stamp: { kind: "server" } },
      ),
    ).toThrow('"bad" is not a media type')
  })
})
