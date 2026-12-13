import { signedAddress } from "./address"

export interface DownloadInit {
  readonly method: "GET"
  readonly headers: Readonly<Record<string, string>>
  readonly redirect: "follow"
  readonly signal: AbortSignal
}

export interface DownloadResponse {
  readonly status: number
  readonly headers: { get(name: string): string | null }
  readonly body: ReadableStream<Uint8Array> | null
  text(): Promise<string>
}

export type DownloadFetch = (url: string, init: DownloadInit) => Promise<DownloadResponse>

export interface DownloadRequest {
  readonly location: string
  readonly maxBytes: number
  readonly signal: AbortSignal
}

export interface DownloadedFile {
  readonly data: Uint8Array
  readonly contentType: string
}

export interface Downloads {
  fetch(request: DownloadRequest): Promise<DownloadedFile>
}

export interface DownloadsDeps {
  readonly server: string
  fetch: DownloadFetch
  deadline(ms: number): AbortSignal
}

export const DOWNLOAD_TIMEOUT_MS = 120_000

const UNKNOWN_TYPE = "application/octet-stream"

const MAX_SHOWN_ANSWER = 300

const tooLarge = (maxBytes: number) => new Error(`the attachment is larger than ${maxBytes} bytes`)

async function bytesOf(response: DownloadResponse, maxBytes: number): Promise<Uint8Array> {
  const given = Number(response.headers.get("content-length") ?? "")
  if (Number.isSafeInteger(given) && given > maxBytes) {
    await response.body?.cancel()
    throw tooLarge(maxBytes)
  }
  if (response.body === null) return new Uint8Array()
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > maxBytes) {
      await reader.cancel()
      throw tooLarge(maxBytes)
    }
    chunks.push(value)
  }
  const data = new Uint8Array(total)
  let at = 0
  for (const chunk of chunks) {
    data.set(chunk, at)
    at += chunk.byteLength
  }
  return data
}

export function createDownloads(deps: DownloadsDeps): Downloads {
  return {
    async fetch(request) {
      const url = signedAddress(deps.server, request.location)
      const timeout = deps.deadline(DOWNLOAD_TIMEOUT_MS)
      let response: DownloadResponse
      try {
        response = await deps.fetch(url.href, {
          method: "GET",
          headers: {},
          redirect: "follow",
          signal: AbortSignal.any([request.signal, timeout]),
        })
      } catch (error) {
        if (timeout.aborted) {
          throw new Error(
            `the download from ${url.host} did not finish within ${DOWNLOAD_TIMEOUT_MS} ms`,
          )
        }
        throw new Error(
          `the download from ${url.host} failed: ${error instanceof Error ? error.message : String(error)}`,
        )
      }
      if (response.status < 200 || response.status >= 300) {
        const answer = (await response.text()).slice(0, MAX_SHOWN_ANSWER).trim()
        throw new Error(
          `the download from ${url.host} failed with HTTP ${response.status}${answer === "" ? "" : `: ${answer}`}`,
        )
      }
      return {
        data: await bytesOf(response, request.maxBytes),
        contentType: response.headers.get("content-type") ?? UNKNOWN_TYPE,
      }
    },
  }
}
