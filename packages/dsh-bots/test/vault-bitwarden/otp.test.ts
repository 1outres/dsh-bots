import { describe, expect, it } from "vitest"
import { decodeBase32 } from "../../src/vault-bitwarden/otp/base32"
import { hotpCode, otpCode, parseOtp } from "../../src/vault-bitwarden/otp/totp"

const encoder = new TextEncoder()
const decoder = new TextDecoder()

function hex(bytes: Uint8Array): string {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("")
}

function parse(text: string) {
  return parseOtp(encoder.encode(text))
}

function codeOf(text: string, timeMs: number): string {
  const parameters = parse(text)
  try {
    const code = otpCode(parameters, timeMs)
    try {
      return decoder.decode(code)
    } finally {
      code.fill(0)
    }
  } finally {
    parameters.secret.fill(0)
  }
}

function hotpOf(
  seed: string,
  counter: number,
  digits: number,
  algorithm: "sha1" | "sha256" | "sha512",
) {
  const secret = decodeBase32(encoder.encode(seed))
  try {
    const code = hotpCode(secret, counter, digits, algorithm)
    try {
      return decoder.decode(code)
    } finally {
      code.fill(0)
    }
  } finally {
    secret.fill(0)
  }
}

const RFC6238 = [
  {
    algorithm: "sha1" as const,
    seed: "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ",
    codes: ["94287082", "07081804", "14050471", "89005924", "69279037", "65353130"],
  },
  {
    algorithm: "sha256" as const,
    seed: "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZA====",
    codes: ["46119246", "68084774", "67062674", "91819424", "90698825", "77737706"],
  },
  {
    algorithm: "sha512" as const,
    seed: "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNA=",
    codes: ["90693936", "25091201", "99943326", "93441116", "38618901", "47863826"],
  },
]

const RFC6238_TIMES = [59, 1111111109, 1111111111, 1234567890, 2000000000, 20000000000]

describe("base32", () => {
  it("reads letters in either case and skips spaces and padding", () => {
    expect(hex(decodeBase32(encoder.encode("jbsw y3dp ehpk 3pxp")))).toBe("48656c6c6f21deadbeef")
    expect(hex(decodeBase32(encoder.encode("JBSWY3DP EHPK3PXP====")))).toBe("48656c6c6f21deadbeef")
  })

  it("refuses characters that are not base32", () => {
    expect(() => decodeBase32(encoder.encode("JBSWY3DP1HPK3PXP"))).toThrow()
    expect(() => decodeBase32(encoder.encode("A"))).toThrow()
    expect(() => decodeBase32(encoder.encode("  "))).toThrow()
  })
})

describe("RFC 6238 one-time passwords", () => {
  it.each(RFC6238)("matches the $algorithm vectors", ({ algorithm, seed, codes }) => {
    expect(RFC6238_TIMES.map((time) => hotpOf(seed, Math.floor(time / 30), 8, algorithm))).toEqual(
      codes,
    )
  })
})

describe("the three ways Bitwarden writes a one-time password", () => {
  const at = 1_700_000_000_000

  it("reads a raw base32 seed with default settings", () => {
    expect(codeOf("jbsw y3dp ehpk 3pxp", at)).toBe("324550")
  })

  it("reads an otpauth URI with its own algorithm, digits and period", () => {
    expect(
      codeOf(
        "otpauth://totp/Example:otpauth@example.test?secret=JBSWY3DPEHPK3PXP&issuer=Example&algorithm=SHA256&digits=8&period=60",
        at,
      ),
    ).toBe("71205722")
  })

  it("reads a steam URI as five letters of Steam's alphabet", () => {
    expect(codeOf("steam://JBSWY3DPEHPK3PXP", at)).toBe("2KM2P")
  })

  it("accepts percent-encoded otpauth values", () => {
    expect(codeOf("otpauth://totp/A?secret=JBSWY3DP%45HPK3PXP&digits=6", at)).toBe("324550")
  })
})

describe("settings", () => {
  it("defaults an otpauth URI to six digits, SHA-1 and thirty seconds", () => {
    const parameters = parse("otpauth://totp/A?secret=JBSWY3DPEHPK3PXP")
    expect(parameters.digits).toBe(6)
    expect(parameters.algorithm).toBe("sha1")
    expect(parameters.period).toBe(30)
    parameters.secret.fill(0)
  })

  it.each([
    "otpauth://hotp/A?secret=JBSWY3DPEHPK3PXP&counter=1",
    "otpauth://totp/A",
    "otpauth://totp/A?secret=",
    "otpauth://totp/A?secret=JBSWY3DPEHPK3PXP&digits=0",
    "otpauth://totp/A?secret=JBSWY3DPEHPK3PXP&digits=11",
    "otpauth://totp/A?secret=JBSWY3DPEHPK3PXP&digits=6.5",
    "otpauth://totp/A?secret=JBSWY3DPEHPK3PXP&period=0",
    "otpauth://totp/A?secret=JBSWY3DPEHPK3PXP&period=soon",
    "otpauth://totp/A?secret=JBSWY3DPEHPK3PXP&algorithm=MD5",
    "otpauth://totp/A?secret=JBSWY3DP1HPK3PXP",
    "otpauth://totp/A?secret=JBSWY3DPEHPK3PXP&secret=JBSWY3DPEHPK3PXP",
    "totp://JBSWY3DPEHPK3PXP",
    "steam://",
    "",
  ])("refuses %s", (text) => {
    expect(() => parse(text)).toThrow()
  })

  it("never puts the seed in the error", () => {
    const error = (() => {
      try {
        parse("otpauth://totp/A?secret=JBSWY3DP1HPK3PXP")
      } catch (thrown) {
        return thrown as Error
      }
      throw new Error("no error")
    })()
    expect(error.message).not.toContain("JBSWY3DP1HPK3PXP")
  })
})
