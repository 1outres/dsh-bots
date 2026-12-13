import { describe, expect, it } from "vitest"
import {
  composeDraft,
  composeForward,
  composeReply,
  composeSend,
  type OriginalFacts,
  originalChanges,
} from "../../src/mail/model/outgoing"
import { previewOf, sizeLabel } from "../../src/mail/model/preview"

const original: OriginalFacts = {
  id: "INBOX:7:3",
  messageId: "<m2@example.net>",
  references: "<m1@example.net>",
  subject: "Lunch?",
  from: "Dave <dave@example.net>",
  to: "ann@example.com, erin@example.net",
  cc: "frank@example.net",
  date: "Fri, 27 Nov 2026 10:00:00 +0000",
  text: "Are you free?\n\nDave",
}

describe("outgoing mail", () => {
  it("composes a new message and refuses one with no recipient or a broken subject", () => {
    const message = composeSend(
      { to: ["Bob <bob@example.com>"], bcc: ["audit@example.com"], subject: " Hi ", body: "b" },
      "ann@example.com",
      [],
    )
    expect(message).toMatchObject({
      from: { address: "ann@example.com" },
      to: [{ name: "Bob", address: "bob@example.com" }],
      bcc: [{ address: "audit@example.com" }],
      subject: "Hi",
    })
    expect(() => composeSend({ to: [], subject: "s", body: "b" }, "ann@example.com", [])).toThrow(
      "no recipient",
    )
    expect(() =>
      composeSend({ to: ["b@example.com"], subject: "s\nBcc: x", body: "b" }, "a@example.com", []),
    ).toThrow("line break")
  })

  it("replies to all with Re:, the quote, In-Reply-To and References, and keeps an opaque thread", () => {
    const reply = composeReply(
      { body: "Yes.", reply_all: true, quote: true },
      "ann@example.com",
      ["ann@example.com"],
      { ...original, threadId: "t-9" },
      [],
    )
    expect(reply.to.map((mailbox) => mailbox.address)).toEqual([
      "dave@example.net",
      "erin@example.net",
    ])
    expect(reply.cc.map((mailbox) => mailbox.address)).toEqual(["frank@example.net"])
    expect(reply.subject).toBe("Re: Lunch?")
    expect(reply.inReplyTo).toBe("<m2@example.net>")
    expect(reply.references).toEqual(["<m1@example.net>", "<m2@example.net>"])
    expect(reply.threadId).toBe("t-9")
    expect(reply.body).toBe(
      "Yes.\n\nOn Fri, 27 Nov 2026 10:00:00 +0000, Dave <dave@example.net> wrote:\n> Are you free?\n>\n> Dave",
    )
    const plain = composeReply(
      { body: "x", reply_all: false, quote: false },
      "ann@example.com",
      ["ann@example.com"],
      original,
      [],
    )
    expect(plain.threadId).toBeUndefined()
  })

  it("leaves out every address of the account from the recipients of a reply to all", () => {
    const own = ["ann@example.com", "ann.alias@example.net"]
    const reply = composeReply(
      { body: "Yes.", reply_all: true, quote: false },
      "ann.alias@example.net",
      own,
      {
        ...original,
        from: "ann@example.com",
        to: "ann.alias@example.net, dave@example.net",
        cc: "ann@example.com, erin@example.net",
      },
      [],
    )
    expect(reply.to.map((mailbox) => mailbox.address)).toEqual(["dave@example.net"])
    expect(reply.cc.map((mailbox) => mailbox.address)).toEqual(["erin@example.net"])
    const fromAlias = composeReply(
      { body: "Yes.", reply_all: true, quote: false },
      "ann.alias@example.net",
      own,
      { ...original, from: "Ann Alias <ann.alias@example.net>", to: "dave@example.net" },
      [],
    )
    expect(fromAlias.to.map((mailbox) => mailbox.address)).toEqual(["dave@example.net"])
  })

  it("forwards the original below a comment", () => {
    const forward = composeForward(
      { to: ["gina@example.org"], comment: "FYI" },
      "ann@example.com",
      original,
      [],
    )
    expect(forward.subject).toBe("Fwd: Lunch?")
    expect(forward.body).toContain("FYI\n\n---------- Forwarded message ---------\nFrom: Dave")
  })

  it("makes a draft, or a reply draft whose recipients default to the sender", () => {
    expect(
      composeDraft({ subject: "s", body: "b" }, "ann@example.com", ["ann@example.com"], undefined)
        .to,
    ).toEqual([])
    const reply = composeDraft(
      { subject: "Re: x", body: "b", bcc: ["a@example.com"] },
      "ann@example.com",
      ["ann@example.com"],
      { ...original, threadId: "t" },
    )
    expect(reply).toMatchObject({
      to: [{ name: "Dave", address: "dave@example.net" }],
      bcc: [{ address: "a@example.com" }],
      subject: "Re: x",
      inReplyTo: "<m2@example.net>",
      threadId: "t",
    })
    expect(
      composeDraft(
        { to: ["z@example.com"], subject: "s", body: "b" },
        "ann@example.com",
        ["ann@example.com"],
        original,
      ).to,
    ).toEqual([{ address: "z@example.com" }])
  })

  it("names the facts of an original that changed", () => {
    expect(originalChanges(original, { ...original, text: "other" })).toEqual([])
    expect(originalChanges(original, { ...original, subject: "Dinner?", from: "x@y.z" })).toEqual([
      "subject",
      "from",
    ])
  })

  it("previews exactly what is sent", () => {
    const message = composeSend(
      { to: ["bob@example.com"], cc: ["c@example.com"], subject: "", body: "text" },
      "ann@example.com",
      [
        {
          source: { kind: "file", path: "/w/a.txt" },
          filename: "a.txt",
          mimeType: "text/plain",
          size: 2048,
          sha256: "ab",
        },
      ],
    )
    expect(previewOf("Send?", message)).toEqual({
      title: "Send?",
      fields: [
        { label: "From", value: "ann@example.com" },
        { label: "To", value: "bob@example.com" },
        { label: "Cc", value: "c@example.com" },
        { label: "Subject", value: "(no subject)" },
        { label: "Attachment 1", value: "a.txt (text/plain, 2.0 KiB, sha256 ab)" },
      ],
      body: "text",
    })
    expect(sizeLabel(10)).toBe("10 B")
    expect(sizeLabel(3 * 1024 * 1024)).toBe("3.0 MiB")
  })
})
