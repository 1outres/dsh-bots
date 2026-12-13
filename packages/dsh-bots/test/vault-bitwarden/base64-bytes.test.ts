import { randomBytes } from "node:crypto"
import { describe, expect, it } from "vitest"
import { decodeBase64UrlBytes } from "../../src/vault-bitwarden/crypto/base64-bytes"

const ascii = (text: string) => new TextEncoder().encode(text)

describe("decodeBase64UrlBytes", () => {
  it("matches Node's base64url decoder for every length", () => {
    for (let length = 0; length < 70; length++) {
      const raw = randomBytes(length)
      const text = raw.toString("base64url")
      expect(Array.from(decodeBase64UrlBytes(ascii(text)))).toEqual(Array.from(raw))
    }
  })

  it("accepts padding at the end", () => {
    expect(Array.from(decodeBase64UrlBytes(ascii("_-8=")))).toEqual([0xff, 0xef])
    expect(Array.from(decodeBase64UrlBytes(ascii("AA==")))).toEqual([0])
  })

  it("leaves the input untouched", () => {
    const input = ascii("AQID")
    decodeBase64UrlBytes(input)
    expect(Array.from(input)).toEqual(Array.from(ascii("AQID")))
  })

  it("refuses characters outside base64url", () => {
    for (const text of ["AQ+D", "AQ/D", "AQ D", "AQ=D", "A", "AQ===", "AQIDé"]) {
      expect(() => decodeBase64UrlBytes(ascii(text))).toThrow("a value is not base64url")
    }
  })

  it("refuses non-zero bits after the last character", () => {
    expect(() => decodeBase64UrlBytes(ascii("AB"))).toThrow("a value is not base64url")
  })
})
