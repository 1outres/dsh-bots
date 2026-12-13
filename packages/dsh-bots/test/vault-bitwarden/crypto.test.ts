import { describe, expect, it } from "vitest"
import { decryptAesCbc } from "../../src/vault-bitwarden/crypto/aes-cbc"
import {
  parseAesCbcEncString,
  parseEncString,
  parseRsaOaepEncString,
} from "../../src/vault-bitwarden/crypto/enc-string"
import {
  deriveMasterKey,
  hkdfExpand,
  type KdfConfig,
  kdfConfigOf,
  stretchMasterKey,
} from "../../src/vault-bitwarden/crypto/kdf"
import { decryptRsaOaep } from "../../src/vault-bitwarden/crypto/rsa"
import { fixture } from "./support/fixtures"

const encoder = new TextEncoder()

interface Organization {
  readonly id: string
  readonly name: string
  readonly key: string
}

const organizationsOf = (profile: Readonly<Record<string, unknown>>): readonly Organization[] =>
  profile.organizations as readonly Organization[]

async function keysOf(name: "pbkdf2" | "argon2id") {
  const data = fixture(name)
  const password = encoder.encode(data.plaintext.account.masterPassword)
  const masterKey = await deriveMasterKey(
    kdfConfigOf(data.token),
    data.plaintext.account.email,
    password,
  )
  password.fill(0)
  const stretched = stretchMasterKey(masterKey)
  const userKey = decryptAesCbc(parseAesCbcEncString(data.token.Key as string), stretched)
  stretched.fill(0)
  return { data, masterKey, userKey }
}

describe.each(["pbkdf2", "argon2id"] as const)("%s keys", (name) => {
  it("derives the master key and the 64-byte user key", async () => {
    const { userKey } = await keysOf(name)
    expect(userKey.length).toBe(64)
    userKey.fill(0)
  })

  it("opens the RSA private key", async () => {
    const { data, userKey } = await keysOf(name)
    const privateKeyDer = decryptAesCbc(
      parseAesCbcEncString(data.profile.privateKey as string),
      userKey,
    )
    expect(privateKeyDer[0]).toBe(0x30)
    privateKeyDer.fill(0)
    userKey.fill(0)
  })

  it.skipIf(name !== "pbkdf2")("opens the organization key", async () => {
    const { data, userKey } = await keysOf(name)
    const privateKeyDer = decryptAesCbc(
      parseAesCbcEncString(data.profile.privateKey as string),
      userKey,
    )
    const organization = organizationsOf(data.profile)[0]
    if (organization === undefined) throw new Error("the fixture has no organization")
    const organizationKey = decryptRsaOaep(parseRsaOaepEncString(organization.key), privateKeyDer)
    expect(organizationKey.length).toBe(64)
    privateKeyDer.fill(0)
    organizationKey.fill(0)
    userKey.fill(0)
  })
})

describe("the key derivation function", () => {
  it("reads the settings of the token answer", () => {
    expect(kdfConfigOf(fixture("pbkdf2").token)).toEqual({
      algorithm: "pbkdf2",
      iterations: 600000,
    })
    expect(kdfConfigOf(fixture("argon2id").token)).toEqual({
      algorithm: "argon2id",
      iterations: 3,
      memoryMiB: 64,
      parallelism: 4,
    })
  })

  it("normalizes the email address for the salt", async () => {
    const data = fixture("pbkdf2")
    const left = await deriveMasterKey(
      kdfConfigOf(data.token),
      `  ${data.plaintext.account.email.toUpperCase()} `,
      encoder.encode(data.plaintext.account.masterPassword),
    )
    const right = await deriveMasterKey(
      kdfConfigOf(data.token),
      data.plaintext.account.email,
      encoder.encode(data.plaintext.account.masterPassword),
    )
    expect(left).toEqual(right)
    left.fill(0)
    right.fill(0)
  })

  it("answers with a different key for a different password", async () => {
    const data = fixture("pbkdf2")
    const left = await deriveMasterKey(
      kdfConfigOf(data.token),
      data.plaintext.account.email,
      encoder.encode("not the fixture password"),
    )
    const right = await deriveMasterKey(
      kdfConfigOf(data.token),
      data.plaintext.account.email,
      encoder.encode(data.plaintext.account.masterPassword),
    )
    expect(left).not.toEqual(right)
    left.fill(0)
    right.fill(0)
  })

  it.each([
    { algorithm: "pbkdf2", iterations: 4999 },
    { algorithm: "pbkdf2", iterations: 2_000_001 },
    { algorithm: "pbkdf2", iterations: 600_000.5 },
    { algorithm: "argon2id", iterations: 1, memoryMiB: 64, parallelism: 4 },
    { algorithm: "argon2id", iterations: 11, memoryMiB: 64, parallelism: 4 },
    { algorithm: "argon2id", iterations: 3, memoryMiB: 14, parallelism: 4 },
    { algorithm: "argon2id", iterations: 3, memoryMiB: 1025, parallelism: 4 },
    { algorithm: "argon2id", iterations: 3, memoryMiB: 64, parallelism: 0 },
    { algorithm: "argon2id", iterations: 3, memoryMiB: 64, parallelism: 17 },
  ])("refuses settings it cannot trust: $algorithm $iterations", async (config) => {
    await expect(
      deriveMasterKey(config as KdfConfig, "a@b.test", encoder.encode("password")),
    ).rejects.toThrow(/outside the range/)
  })

  it("refuses another kind of key derivation", async () => {
    await expect(
      deriveMasterKey(
        { algorithm: "scrypt" } as unknown as KdfConfig,
        "a@b.test",
        encoder.encode("password"),
      ),
    ).rejects.toThrow(/outside the range/)
  })

  it("refuses a token answer without the settings", () => {
    expect(() => kdfConfigOf({ Kdf: 2, KdfIterations: 600000 })).toThrow(/outside the range/)
    expect(() => kdfConfigOf({ Kdf: 0 })).toThrow(/outside the range/)
    expect(() => kdfConfigOf({})).toThrow(/outside the range/)
  })

  it("expands only, without an extract step", () => {
    const prk = Uint8Array.from(
      Buffer.from("077709362c2e32df0ddc3f0dc47bba6390b6c73bb50f9c3122ec844ad7c2b3e5", "hex"),
    )
    const info = Uint8Array.from(Buffer.from("f0f1f2f3f4f5f6f7f8f9", "hex"))
    const output = hkdfExpand(prk, info, 42)
    expect(Buffer.from(output).toString("hex")).toBe(
      "3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5bf34007208d5b887185865",
    )
    output.fill(0)
  })
})

describe("encrypted strings", () => {
  it("reads a type 2 value of the fixture", () => {
    const parsed = parseEncString(fixture("pbkdf2").token.Key as string)
    expect(parsed.type).toBe(2)
    if (parsed.type !== 2) throw new Error("not type 2")
    expect(parsed.iv.length).toBe(16)
    expect(parsed.mac.length).toBe(32)
    expect(parsed.ciphertext.length % 16).toBe(0)
  })

  it.each(["0.AAAA", "1.AAAA", "6.AAAA", "7.AAAA"])(
    "refuses a value it cannot check: %s",
    (text) => {
      expect(() => parseEncString(text)).toThrow(/type/)
    },
  )

  it.each([
    "2.",
    "2.AAAA",
    "2.AAAA|BBBB",
    "2.AAAA|BBBB|CCCC|DDDD",
    "3.AAAA|BBBB|CCCC",
    "2.!!!!|BBBB|CCCC",
    "2.AAAA|BBBB|CCCC",
    "2.bm9wZQ==",
  ])("refuses a broken value: %s", (text) => {
    expect(() => parseEncString(text)).toThrow()
  })

  it("refuses a changed ciphertext", async () => {
    const { data, userKey } = await keysOf("pbkdf2")
    const enc = parseAesCbcEncString(data.token.Key as string)
    if (enc.type !== 2) throw new Error("not type 2")
    enc.ciphertext[0] = (enc.ciphertext[0] ?? 0) ^ 1
    expect(() => decryptAesCbc(enc, userKey)).toThrow(/integrity/)
    userKey.fill(0)
  })

  it("refuses a changed authentication code", async () => {
    const { data, userKey } = await keysOf("pbkdf2")
    const enc = parseAesCbcEncString(data.token.Key as string)
    if (enc.type !== 2) throw new Error("not type 2")
    enc.mac[0] = (enc.mac[0] ?? 0) ^ 1
    expect(() => decryptAesCbc(enc, userKey)).toThrow(/integrity/)
    userKey.fill(0)
  })

  it("refuses a symmetric key of the wrong length", async () => {
    const { data } = await keysOf("pbkdf2")
    const enc = parseAesCbcEncString(data.token.Key as string)
    expect(() => decryptAesCbc(enc, new Uint8Array(32))).toThrow(/64 bytes/)
  })

  it("refuses a changed organization key", async () => {
    const { data, userKey } = await keysOf("pbkdf2")
    const organization = organizationsOf(data.profile)[0]
    if (organization === undefined) throw new Error("the fixture has no organization")
    const privateKeyDer = decryptAesCbc(
      parseAesCbcEncString(data.profile.privateKey as string),
      userKey,
    )
    const enc = parseEncString(organization.key)
    if (enc.type !== 4) throw new Error("not type 4")
    enc.ciphertext[enc.ciphertext.length - 1] = (enc.ciphertext[enc.ciphertext.length - 1] ?? 0) ^ 1
    expect(() => decryptRsaOaep(enc, privateKeyDer)).toThrow()
    privateKeyDer.fill(0)
    userKey.fill(0)
  })
})
