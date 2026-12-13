import {
  type CipherRecord,
  type ProfileRecord,
  readCipher,
  readProfile,
  readSync,
  type SyncRecord,
} from "../vault/read"
import { ServerFailure } from "./failure"
import { baseHeaders } from "./headers"
import { requestJson } from "./request"
import type { Transport } from "./transport"
import type { ServerEndpoints } from "./urls"

export interface ApiOptions {
  readonly transport: Transport
  readonly endpoints: ServerEndpoints
  accessToken(signal: AbortSignal): Promise<string>
}

async function get(options: ApiOptions, url: string, signal: AbortSignal): Promise<unknown> {
  const token = await options.accessToken(signal)
  return requestJson(
    options.transport,
    {
      method: "GET",
      url: new URL(url),
      headers: { ...baseHeaders(), authorization: `Bearer ${token}` },
    },
    signal,
  )
}

export async function profileOf(options: ApiOptions, signal: AbortSignal): Promise<ProfileRecord> {
  return readProfile(await get(options, `${options.endpoints.api}/accounts/profile`, signal))
}

export async function syncOf(options: ApiOptions, signal: AbortSignal): Promise<SyncRecord> {
  return readSync(await get(options, `${options.endpoints.api}/sync?excludeDomains=true`, signal))
}

export async function cipherOf(
  options: ApiOptions,
  itemId: string,
  signal: AbortSignal,
): Promise<CipherRecord | undefined> {
  try {
    return readCipher(
      await get(options, `${options.endpoints.api}/ciphers/${encodeURIComponent(itemId)}`, signal),
    )
  } catch (error) {
    if (error instanceof ServerFailure && error.reason === "not-found") return undefined
    throw error
  }
}
