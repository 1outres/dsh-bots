import { describe, expect, it } from "vitest"
import {
  domainOf,
  parseAddressList,
  parseMailbox,
  parseMailboxes,
  readMailboxes,
  sameAddress,
  showMailbox,
} from "../../src/mail/model/addresses"

describe("mailboxes", () => {
  it("parse a name and an address", () => {
    expect(parseMailbox('"Ann Example" <ann@example.com>')).toEqual({
      name: "Ann Example",
      address: "ann@example.com",
    })
    expect(parseMailbox(" bob@example.org ")).toEqual({ address: "bob@example.org" })
    expect(() => parseMailbox("not an address")).toThrow("is not an email address")
    expect(() => parseMailbox("a@example.com\r\nBcc: x@evil.example")).toThrow("line break")
    expect(() => parseMailboxes(["ok@example.com", "bad"], "to")).toThrow("to: ")
  })

  it("read a header with several mailboxes and skip what is not one", () => {
    expect(readMailboxes('"Doe, Jane" <jane@example.com>, bob@example.org, junk')).toEqual([
      { name: "Doe, Jane", address: "jane@example.com" },
      { address: "bob@example.org" },
    ])
    expect(readMailboxes(undefined)).toEqual([])
  })

  it("parse a whole address list or nothing, decoding only display names", () => {
    const upper = (name: string) => name.toUpperCase()
    expect(parseAddressList('"Doe, Jane" <jane@example.com>, bob@example.org', upper)).toEqual([
      { name: "DOE, JANE", address: "jane@example.com" },
      { address: "bob@example.org" },
    ])
    expect(parseAddressList("a@example.com, junk", upper)).toBeUndefined()
    expect(parseAddressList("", upper)).toBeUndefined()
    expect(parseAddressList("=?UTF-8?B?eA==?=@example.com", upper)).toBeUndefined()
  })

  it("show, compare and give the domain of an address", () => {
    expect(showMailbox({ name: "Ann", address: "ann@example.com" })).toBe("Ann <ann@example.com>")
    expect(sameAddress("Ann@Example.com", "ann@example.COM")).toBe(true)
    expect(domainOf("ann@Example.COM")).toBe("example.com")
    expect(domainOf("taro@例え.jp")).toBe("xn--r8jz45g.jp")
  })
})
