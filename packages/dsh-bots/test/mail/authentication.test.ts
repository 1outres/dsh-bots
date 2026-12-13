import { describe, expect, it } from "vitest"
import { parseAuthenticationResults, verifiesFrom } from "../../src/mail/auth/results"

describe("Authentication-Results", () => {
  it("parse the authserv-id, methods, results and properties without comments", () => {
    expect(
      parseAuthenticationResults(
        "mail.protonmail.ch; dmarc=pass (p=quarantine dis=none)\r\n header.from=example.com; dkim=pass (2048-bit key) header.d=example.com header.i=@example.com",
      ),
    ).toEqual({
      authservId: "mail.protonmail.ch",
      results: [
        { method: "dmarc", result: "pass", properties: { "header.from": "example.com" } },
        {
          method: "dkim",
          result: "pass",
          properties: { "header.d": "example.com", "header.i": "@example.com" },
        },
      ],
    })
    expect(parseAuthenticationResults("  ")).toBeUndefined()
  })

  it("verify a From domain only for the trusted authserv-id", () => {
    const trusted = "mx.google.com"
    expect(
      verifiesFrom("mx.google.com; dmarc=pass header.from=example.com", "example.com", trusted),
    ).toBe(true)
    expect(
      verifiesFrom("mx.google.com; dkim=pass header.i=@example.com", "mail.example.com", trusted),
    ).toBe(true)
    expect(
      verifiesFrom("mx.google.com; dkim=pass header.d=mail.example.com", "example.com", trusted),
    ).toBe(false)
    expect(
      verifiesFrom("evil.example; dmarc=pass header.from=example.com", "example.com", trusted),
    ).toBe(false)
    expect(
      verifiesFrom(
        "mail.protonmail.ch; dmarc=pass header.from=example.com",
        "example.com",
        "mail.protonmail.ch",
      ),
    ).toBe(true)
    expect(verifiesFrom(undefined, "example.com", trusted)).toBe(false)
  })
})
