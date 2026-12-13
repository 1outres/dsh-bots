import { describe, expect, it } from "vitest"
import {
  htmlBodyOf,
  saveFormatOf,
  saveMessagePreview,
} from "../../src/mail/tools/save-message-tool"

describe("saving a message", () => {
  it("takes only an eml or html format", () => {
    expect(saveFormatOf("eml")).toBe("eml")
    expect(saveFormatOf("html")).toBe("html")
    expect(() => saveFormatOf("text")).toThrow('format must be "eml" or "html"')
  })

  it("turns an HTML body into UTF-8 bytes and refuses a message without one", () => {
    expect(new TextDecoder().decode(htmlBodyOf("m1", "<p>café</p>"))).toBe("<p>café</p>")
    expect(() => htmlBodyOf("m1", undefined)).toThrow("message m1 has no HTML body")
  })

  it("shows the message, the path and the format for approval", () => {
    expect(
      saveMessagePreview({ message_id: "INBOX:1:2", path: "mail/a.eml", format: "eml" }),
    ).toEqual({
      title: "Save this message?",
      fields: [
        { label: "Message", value: "INBOX:1:2" },
        { label: "Path", value: "mail/a.eml" },
        { label: "Format", value: "eml" },
      ],
    })
  })
})
