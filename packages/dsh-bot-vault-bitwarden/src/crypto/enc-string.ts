import { decodeBase64 } from "./base64"

export interface AesCbcEncString {
  readonly type: 2
  readonly iv: Uint8Array
  readonly ciphertext: Uint8Array
  readonly mac: Uint8Array
}

export interface RsaOaepEncString {
  readonly type: 4
  readonly ciphertext: Uint8Array
}

export type EncString = AesCbcEncString | RsaOaepEncString

const IV_BYTES = 16
const MAC_BYTES = 32
const BLOCK_BYTES = 16
const RSA_BYTES = 256

const broken = () => new Error("the server sent a broken encrypted value")

function type2(rest: string): AesCbcEncString {
  const parts = rest.split("|")
  if (parts.length !== 3) throw broken()
  const [ivText, ciphertextText, macText] = parts as [string, string, string]
  const iv = decodeBase64(ivText)
  const ciphertext = decodeBase64(ciphertextText)
  const mac = decodeBase64(macText)
  if (
    iv.length !== IV_BYTES ||
    mac.length !== MAC_BYTES ||
    ciphertext.length === 0 ||
    ciphertext.length % BLOCK_BYTES !== 0
  ) {
    throw broken()
  }
  return { type: 2, iv, ciphertext, mac }
}

function type4(rest: string): RsaOaepEncString {
  const ciphertext = decodeBase64(rest)
  if (ciphertext.length !== RSA_BYTES) throw broken()
  return { type: 4, ciphertext }
}

export function parseEncString(text: string): EncString {
  const dot = text.indexOf(".")
  if (dot <= 0) throw broken()
  const typeText = text.slice(0, dot)
  if (!/^[0-9]+$/.test(typeText)) throw broken()
  const type = Number(typeText)
  const rest = text.slice(dot + 1)
  if (type === 2) return type2(rest)
  if (type === 4) return type4(rest)
  throw new Error(
    `the server sent an encrypted value of type ${type}, which this provider cannot read`,
  )
}

export function parseAesCbcEncString(text: string): AesCbcEncString {
  const value = parseEncString(text)
  if (value.type !== 2) {
    throw new Error(
      `the server sent an encrypted value of type ${value.type}, which this provider cannot read`,
    )
  }
  return value
}

export function parseRsaOaepEncString(text: string): RsaOaepEncString {
  const value = parseEncString(text)
  if (value.type !== 4) {
    throw new Error(
      `the server sent an encrypted value of type ${value.type}, which this provider cannot read`,
    )
  }
  return value
}
