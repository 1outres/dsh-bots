import { createHmac } from "node:crypto"
import { decodeBase32 } from "./base32"

export type OtpAlgorithm = "sha1" | "sha256" | "sha512"
export type OtpMode = "totp" | "steam"

export interface OtpParameters {
  readonly secret: Uint8Array
  readonly algorithm: OtpAlgorithm
  readonly digits: number
  readonly period: number
  readonly mode: OtpMode
}

const STEAM_ALPHABET = "23456789BCDFGHJKMNPQRTVWXY"
const STEAM_DIGITS = 5
const MAX_DIGITS = 10
const UINT32 = 0xffffffff

const broken = () => new Error("this provider cannot read this one-time password")
const badSeed = () => new Error("the one-time password seed is not valid")
const badTime = () => new Error("the time for a one-time password is not valid")

const lower = (byte: number): number => (byte >= 0x41 && byte <= 0x5a ? byte + 32 : byte)

function hasPrefix(bytes: Uint8Array, prefix: string): boolean {
  if (bytes.length < prefix.length) return false
  for (let index = 0; index < prefix.length; index++) {
    if (lower(bytes[index] as number) !== prefix.charCodeAt(index)) return false
  }
  return true
}

function asciiEqualsIgnoreCase(bytes: Uint8Array, text: string): boolean {
  if (bytes.length !== text.length) return false
  for (let index = 0; index < text.length; index++) {
    if (lower(bytes[index] as number) !== text.charCodeAt(index)) return false
  }
  return true
}

function percentDecode(bytes: Uint8Array): Uint8Array {
  const output: number[] = []
  for (let index = 0; index < bytes.length; index++) {
    const byte = bytes[index] as number
    if (byte !== 0x25) {
      output.push(byte)
      continue
    }
    const high = hexValue(bytes[index + 1])
    const low = hexValue(bytes[index + 2])
    if (high < 0 || low < 0) throw broken()
    output.push(high * 16 + low)
    index += 2
  }
  return Uint8Array.from(output)
}

function hexValue(byte: number | undefined): number {
  if (byte === undefined) return -1
  if (byte >= 0x30 && byte <= 0x39) return byte - 0x30
  if (byte >= 0x41 && byte <= 0x46) return byte - 0x41 + 10
  if (byte >= 0x61 && byte <= 0x66) return byte - 0x61 + 10
  return -1
}

function decimalOf(bytes: Uint8Array): number {
  if (bytes.length === 0 || bytes.length > 9) throw broken()
  let value = 0
  for (const byte of bytes) {
    if (byte < 0x30 || byte > 0x39) throw broken()
    value = value * 10 + (byte - 0x30)
  }
  return value
}

function algorithmOf(bytes: Uint8Array): OtpAlgorithm {
  if (asciiEqualsIgnoreCase(bytes, "sha1")) return "sha1"
  if (asciiEqualsIgnoreCase(bytes, "sha256")) return "sha256"
  if (asciiEqualsIgnoreCase(bytes, "sha512")) return "sha512"
  throw broken()
}

function parseOtpAuth(text: Uint8Array): OtpParameters {
  const prefix = "otpauth://"
  let at = prefix.length
  const authorityStart = at
  while (at < text.length) {
    const byte = text[at] as number
    if (byte === 0x2f || byte === 0x3f) break
    at++
  }
  const authority = text.subarray(authorityStart, at)
  if (!asciiEqualsIgnoreCase(authority, "totp")) throw broken()
  let queryStart = -1
  for (let index = at; index < text.length; index++) {
    if (text[index] === 0x3f) {
      queryStart = index
      break
    }
  }
  if (queryStart < 0) throw broken()
  const query = text.subarray(queryStart + 1)
  let secret: Uint8Array | undefined
  try {
    let algorithm: OtpAlgorithm = "sha1"
    let digits = 6
    let period = 30
    for (const pair of splitBytes(query, 0x26)) {
      if (pair.length === 0) continue
      const equals = pair.indexOf(0x3d)
      if (equals <= 0) throw broken()
      const name = pair.subarray(0, equals)
      const value = percentDecode(pair.subarray(equals + 1))
      try {
        if (asciiEqualsIgnoreCase(name, "secret")) {
          if (secret !== undefined) {
            value.fill(0)
            throw broken()
          }
          secret = value
        } else if (asciiEqualsIgnoreCase(name, "algorithm")) {
          algorithm = algorithmOf(value)
        } else if (asciiEqualsIgnoreCase(name, "digits")) {
          digits = decimalOf(value)
        } else if (asciiEqualsIgnoreCase(name, "period")) {
          period = decimalOf(value)
        }
      } finally {
        if (!asciiEqualsIgnoreCase(name, "secret")) value.fill(0)
      }
    }
    if (secret === undefined || secret.length === 0) throw broken()
    if (digits < 1 || digits > MAX_DIGITS || period < 1) throw broken()
    return { secret: decodeBase32(secret), algorithm, digits, period, mode: "totp" }
  } finally {
    secret?.fill(0)
  }
}

function splitBytes(bytes: Uint8Array, separator: number): Uint8Array[] {
  const parts: Uint8Array[] = []
  let start = 0
  for (let index = 0; index < bytes.length; index++) {
    if (bytes[index] === separator) {
      parts.push(bytes.subarray(start, index))
      start = index + 1
    }
  }
  parts.push(bytes.subarray(start))
  return parts
}

export function parseOtp(text: Uint8Array): OtpParameters {
  if (hasPrefix(text, "steam://")) {
    const seed = decodeBase32(text.subarray("steam://".length))
    return { secret: seed, algorithm: "sha1", digits: STEAM_DIGITS, period: 30, mode: "steam" }
  }
  if (hasPrefix(text, "otpauth://")) return parseOtpAuth(text)
  return { secret: decodeBase32(text), algorithm: "sha1", digits: 6, period: 30, mode: "totp" }
}

function truncatedValue(digest: Buffer): number {
  const offset = (digest[digest.length - 1] as number) & 0x0f
  return (
    (((digest[offset] as number) & 0x7f) << 24) |
    (((digest[offset + 1] as number) & 0xff) << 16) |
    (((digest[offset + 2] as number) & 0xff) << 8) |
    ((digest[offset + 3] as number) & 0xff)
  )
}

function counterBytes(counter: number): Uint8Array {
  if (!Number.isSafeInteger(counter) || counter < 0) throw badTime()
  const bytes = new Uint8Array(8)
  let remaining = counter
  for (let index = 7; index >= 0; index--) {
    bytes[index] = remaining % 256
    remaining = Math.floor(remaining / 256)
  }
  return bytes
}

function digitsOf(value: number, digits: number): Uint8Array {
  const output = new Uint8Array(digits)
  let remaining = value % 10 ** digits
  for (let index = digits - 1; index >= 0; index--) {
    output[index] = 0x30 + (remaining % 10)
    remaining = Math.floor(remaining / 10)
  }
  return output
}

export function hotpCode(
  secret: Uint8Array,
  counter: number,
  digits: number,
  algorithm: OtpAlgorithm,
): Uint8Array {
  if (!Number.isInteger(digits) || digits < 1 || digits > MAX_DIGITS) throw broken()
  const message = counterBytes(counter)
  try {
    const hmac = createHmac(algorithm, secret)
    hmac.update(message)
    const digest = hmac.digest()
    try {
      return digitsOf(truncatedValue(digest) & UINT32, digits)
    } finally {
      digest.fill(0)
    }
  } finally {
    message.fill(0)
  }
}

function steamCode(secret: Uint8Array, counter: number): Uint8Array {
  const message = counterBytes(counter)
  try {
    const hmac = createHmac("sha1", secret)
    hmac.update(message)
    const digest = hmac.digest()
    try {
      let value = truncatedValue(digest)
      const output = new Uint8Array(STEAM_DIGITS)
      for (let index = 0; index < STEAM_DIGITS; index++) {
        output[index] = STEAM_ALPHABET.charCodeAt(value % STEAM_ALPHABET.length)
        value = Math.floor(value / STEAM_ALPHABET.length)
      }
      return output
    } finally {
      digest.fill(0)
    }
  } finally {
    message.fill(0)
  }
}

export function otpCode(parameters: OtpParameters, timeMs: number): Uint8Array {
  if (!Number.isFinite(timeMs) || timeMs < 0) throw badTime()
  if (parameters.period < 1) throw badSeed()
  const counter = Math.floor(timeMs / 1000 / parameters.period)
  if (parameters.mode === "steam") return steamCode(parameters.secret, counter)
  return hotpCode(parameters.secret, counter, parameters.digits, parameters.algorithm)
}
