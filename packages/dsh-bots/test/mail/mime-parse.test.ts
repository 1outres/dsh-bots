import { describe, expect, it } from "vitest"
import { buildMime } from "../../src/mail/mime/build"
import { parseMessage } from "../../src/mail/mime/parse"
import { fieldsNamed } from "../../src/mail/model/message"

const encoder = new TextEncoder()
const raw = (lines: readonly string[]) => encoder.encode(lines.join("\r\n"))

describe("parsing RFC 5322", () => {
  it("reads the headers, the text and the attachments of a message this library built", async () => {
    const mime = buildMime(
      {
        from: { name: "Doe, Jane", address: "jane@example.com" },
        to: [{ name: "山田 太郎", address: "taro@example.jp" }],
        cc: [],
        bcc: [{ address: "audit@example.com" }],
        subject: "四半期レポート / Q3",
        body: "Hi\nthere",
        inReplyTo: "<m1@example.net>",
        references: ["<m0@example.net>", "<m1@example.net>"],
        attachments: [
          { filename: "報告.txt", mimeType: "text/plain", data: encoder.encode("numbers") },
        ],
      },
      {
        bcc: "header",
        stamp: { kind: "client", date: Date.UTC(2026, 10, 30), messageId: "<n1@example.com>" },
      },
    )
    const parsed = await parseMessage(encoder.encode(mime))
    expect(parsed.message).toMatchObject({
      from: '"Doe, Jane" <jane@example.com>',
      to: "山田 太郎 <taro@example.jp>",
      bcc: "audit@example.com",
      subject: "四半期レポート / Q3",
      date: "Mon, 30 Nov 2026 00:00:00 +0000",
      messageId: "<n1@example.com>",
      inReplyTo: "<m1@example.net>",
      references: "<m0@example.net> <m1@example.net>",
      text: "Hi\nthere",
      attachments: [{ index: 0, filename: "報告.txt", mimeType: "text/plain", size: 7 }],
      fromMailboxes: [{ name: "Doe, Jane", address: "jane@example.com" }],
    })
    expect(new TextDecoder().decode(parsed.attachmentData[0])).toBe("numbers")
  })

  it("keeps every header field in order, so repeated fields can be counted", async () => {
    const parsed = await parseMessage(
      raw([
        "X-Pm-Origin: external",
        "Authentication-Results: mail.protonmail.ch; dmarc=pass (p=none dis=none)",
        " header.from=example.com",
        "Authentication-Results: mail.protonmail.ch; spf=pass smtp.mailfrom=example.com",
        "X-Pm-Origin: internal",
        "From: Ann <ann@example.com>",
        "Subject: =?UTF-8?B?44GT44KT44Gr44Gh44Gv?=",
        "",
        "",
      ]),
    )
    expect(fieldsNamed(parsed.message, "x-pm-origin")).toEqual(["external", "internal"])
    expect(fieldsNamed(parsed.message, "Authentication-Results")).toEqual([
      "mail.protonmail.ch; dmarc=pass (p=none dis=none) header.from=example.com",
      "mail.protonmail.ch; spf=pass smtp.mailfrom=example.com",
    ])
    expect(parsed.message.subject).toBe("こんにちは")
    expect(parsed.message.fromMailboxes).toEqual([{ name: "Ann", address: "ann@example.com" }])
    expect(parsed.message.text).toBe("")
    expect(parsed.message.attachments).toEqual([])
  })

  it("reads an HTML-only message as text", async () => {
    const parsed = await parseMessage(
      raw([
        "From: a@example.com",
        "Content-Type: text/html; charset=utf-8",
        "",
        "<p>Hello <b>you</b></p><p>Bye</p>",
      ]),
    )
    expect(parsed.message.text).toBe("Hello you\nBye")
  })
})

describe("the From mailboxes", () => {
  const fromOf = async (from: string) =>
    (await parseMessage(raw([`From: ${from}`, "", ""]))).message.fromMailboxes

  it("decode only the display names", async () => {
    expect(await fromOf("=?UTF-8?B?5aSq6YOO?= <taro@example.jp>")).toEqual([
      { name: "太郎", address: "taro@example.jp" },
    ])
    expect(await fromOf("=?UTF-8?B?Ym90QHByb3Rvbi5tZQ==?=")).toBeUndefined()
  })

  it("are missing when any part does not parse", async () => {
    expect(await fromOf("a@example.com, <garbage>")).toBeUndefined()
    expect(await fromOf("a@example.com, b@example.org")).toEqual([
      { address: "a@example.com" },
      { address: "b@example.org" },
    ])
  })
})
