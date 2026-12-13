import { describe, expect, it } from "vitest"
import * as imap from "../../src/mail/entries/imap"
import * as main from "../../src/mail/index"

describe("the library's entry points", () => {
  it("keep the protocol-free parts in the main entry", () => {
    expect(Object.keys(main)).toEqual(
      expect.arrayContaining([
        "buildMime",
        "composeReply",
        "outgoingTools",
        "protonSender",
        "untrusted",
      ]),
    )
    expect(Object.keys(main)).not.toEqual(expect.arrayContaining(["openImap"]))
    for (const name of [
      "openImap",
      "submit",
      "parseMessage",
      "mailTools",
      "mailEvents",
      "MailServerError",
      "createSentMessages",
    ]) {
      expect(Object.keys(main)).not.toContain(name)
    }
  })

  it("put IMAP, SMTP, parsing, the IMAP tools and the events in the imap entry", () => {
    for (const name of [
      "openImap",
      "withImap",
      "submit",
      "parseMessage",
      "mailTools",
      "mailEvents",
      "mailSenders",
      "createSentMessages",
      "MailServerError",
    ]) {
      expect(Object.keys(imap)).toContain(name)
    }
  })
})
