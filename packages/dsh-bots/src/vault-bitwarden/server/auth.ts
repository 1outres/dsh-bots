import { createHmac } from "node:crypto"
import { type KdfConfig, kdfConfigOf } from "../crypto/kdf"
import { uuidFromBytes } from "./device"
import { ServerFailure } from "./failure"
import { baseHeaders } from "./headers"
import { requestJson } from "./request"
import type { Transport } from "./transport"
import type { ServerEndpoints } from "./urls"

export interface LoginToken {
  readonly accessToken: string
  readonly expiresAt: number
  readonly kdf: KdfConfig
  readonly userKey: string
}

export interface LoginOptions {
  readonly transport: Transport
  readonly endpoints: ServerEndpoints
  readonly clientId: string
  readonly clientSecret: Uint8Array
  readonly deviceIdentifier: string
  now(): number
}

const DEVICE_MESSAGE = new TextEncoder().encode("dsh-bots device identifier")
const UNRESERVED = (byte: number): boolean =>
  (byte >= 0x41 && byte <= 0x5a) ||
  (byte >= 0x61 && byte <= 0x7a) ||
  (byte >= 0x30 && byte <= 0x39) ||
  byte === 0x2d ||
  byte === 0x2e ||
  byte === 0x5f ||
  byte === 0x7e
const HEX = "0123456789ABCDEF"

function percentEncode(bytes: Uint8Array): Uint8Array {
  const output: number[] = []
  for (const byte of bytes) {
    if (UNRESERVED(byte)) {
      output.push(byte)
      continue
    }
    output.push(0x25, HEX.charCodeAt(byte >> 4), HEX.charCodeAt(byte & 15))
  }
  return Uint8Array.from(output)
}

export function deviceIdentifierOf(clientSecret: Uint8Array): string {
  const hmac = createHmac("sha256", clientSecret)
  hmac.update(DEVICE_MESSAGE)
  const digest = hmac.digest()
  try {
    return uuidFromBytes(digest.subarray(0, 16))
  } finally {
    digest.fill(0)
  }
}

export function tokenForm(
  clientId: string,
  clientSecret: Uint8Array,
  deviceIdentifier: string,
): Uint8Array {
  const fixed = `scope=api&client_id=${clientId}&deviceType=25&deviceIdentifier=${deviceIdentifier}&deviceName=dsh-bots&grant_type=client_credentials&client_secret=`
  const prefix = new TextEncoder().encode(fixed)
  const encoded = percentEncode(clientSecret)
  const body = new Uint8Array(prefix.length + encoded.length)
  body.set(prefix)
  body.set(encoded, prefix.length)
  prefix.fill(0)
  encoded.fill(0)
  return body
}

const invalid = () => new ServerFailure("invalid-response")

function recordOf(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw invalid()
  return value as Record<string, unknown>
}

export async function login(options: LoginOptions, signal: AbortSignal): Promise<LoginToken> {
  const body = tokenForm(options.clientId, options.clientSecret, options.deviceIdentifier)
  let answer: unknown
  try {
    answer = await requestJson(
      options.transport,
      {
        method: "POST",
        url: new URL(`${options.endpoints.identity}/connect/token`),
        headers: {
          ...baseHeaders(),
          "content-type": "application/x-www-form-urlencoded; charset=utf-8",
        },
        body,
      },
      signal,
    )
  } catch (error) {
    if (
      error instanceof ServerFailure &&
      (error.reason === "unauthorized" ||
        error.reason === "forbidden" ||
        error.reason === "not-found" ||
        error.reason === "refused")
    ) {
      throw new ServerFailure("unauthorized", "the server did not accept the personal API key")
    }
    throw error
  } finally {
    body.fill(0)
  }
  const token = recordOf(answer)
  const accessToken = token.access_token
  const expiresIn = token.expires_in
  const userKey = token.Key
  if (
    typeof accessToken !== "string" ||
    accessToken === "" ||
    typeof expiresIn !== "number" ||
    !Number.isFinite(expiresIn) ||
    expiresIn <= 0 ||
    typeof userKey !== "string" ||
    userKey === ""
  ) {
    throw invalid()
  }
  return {
    accessToken,
    expiresAt: options.now() + expiresIn * 1000,
    kdf: kdfConfigOf(token),
    userKey,
  }
}
