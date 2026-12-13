import { describe, expect, it } from "vitest"
import type { OriginalFacts } from "../../src/mail/model/outgoing"
import { chooseSenderAddress } from "../../src/mail/model/sender"

const OWN = ["bot@proton.me", "bot.alias@pm.me"]
const MAIN = "bot@proton.me"

const original = (to: string, cc = ""): OriginalFacts => ({
  id: "INBOX:1:1",
  subject: "Lunch?",
  from: "Ann <ann@example.com>",
  to,
  cc,
  date: "Fri, 27 Nov 2026 10:00:00 +0000",
})

describe("the sender address of an outgoing mail", () => {
  it("takes an address of the account as the account writes it", () => {
    expect(chooseSenderAddress({ requested: "BOT.ALIAS@PM.ME", own: OWN, main: MAIN })).toBe(
      "bot.alias@pm.me",
    )
  })

  it("refuses an address that is not an address of the account", () => {
    expect(() => chooseSenderAddress({ requested: "x@y.z", own: OWN, main: MAIN })).toThrow(
      "x@y.z is not an address of this account; use one of: bot@proton.me, bot.alias@pm.me",
    )
  })

  it("uses the main address for a new mail", () => {
    expect(chooseSenderAddress({ own: OWN, main: MAIN })).toBe(MAIN)
  })

  it("takes an explicit address over the one in the original", () => {
    expect(
      chooseSenderAddress({
        requested: MAIN,
        own: OWN,
        main: MAIN,
        original: original("bot.alias@pm.me"),
      }),
    ).toBe(MAIN)
  })

  it("uses the one address of the account in the original's To and Cc", () => {
    expect(
      chooseSenderAddress({
        own: OWN,
        main: MAIN,
        original: original("Ann <ann@example.com>, bot.alias@pm.me"),
      }),
    ).toBe("bot.alias@pm.me")
    expect(
      chooseSenderAddress({
        own: OWN,
        main: MAIN,
        original: original("ann@example.com", "Bot Alias <BOT.ALIAS@PM.ME>"),
      }),
    ).toBe("bot.alias@pm.me")
  })

  it("uses the main address when the original has no address of the account", () => {
    expect(
      chooseSenderAddress({
        own: OWN,
        main: MAIN,
        original: original("ann@example.com", "erin@example.net"),
      }),
    ).toBe(MAIN)
  })

  it("uses the main address when the original has two addresses of the account", () => {
    expect(
      chooseSenderAddress({
        own: OWN,
        main: MAIN,
        original: original("bot@proton.me, ann@example.com", "bot.alias@pm.me"),
      }),
    ).toBe(MAIN)
  })

  it("counts one address written twice as one address, whatever its case", () => {
    expect(
      chooseSenderAddress({
        own: OWN,
        main: MAIN,
        original: original("bot.alias@pm.me, BOT.ALIAS@PM.ME"),
      }),
    ).toBe("bot.alias@pm.me")
  })
})
