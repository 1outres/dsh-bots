import * as main from "@loutres/dsh-bot-mail"
import * as imap from "@loutres/dsh-bot-mail/imap"
import { describe, expect, it } from "vitest"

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
