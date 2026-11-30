export interface UploadInit {
  readonly method: "POST" | "PUT"
  readonly headers: Readonly<Record<string, string>>
  readonly body: FormData | Uint8Array<ArrayBuffer>
  readonly redirect: "manual"
  readonly signal: AbortSignal
}

export interface UploadResponse {
  readonly status: number
  text(): Promise<string>
}

export type UploadFetch = (url: string, init: UploadInit) => Promise<UploadResponse>

export type UploadTarget =
  | {
      readonly mode: "post"
      readonly uploadUrl: string
      readonly form: Readonly<Record<string, string>>
    }
  | {
      readonly mode: "put"
      readonly url: string
      readonly headers: Readonly<Record<string, string>>
    }

export interface UploadFile {
  readonly name: string
  readonly contentType: string
  readonly data: Uint8Array
}

export interface Uploads {
  send(target: UploadTarget, file: UploadFile, signal: AbortSignal): Promise<void>
}

export interface UploadsDeps {
  readonly server: string
  readonly fetch: UploadFetch
  deadline(ms: number): AbortSignal
}

export const UPLOAD_TIMEOUT_MS = 120_000

const MAX_SHOWN_ANSWER = 300

export function uploadAddress(server: string, address: string): URL {
  if (address.startsWith("/") && !address.startsWith("//")) return new URL(`${server}${address}`)
  let url: URL
  try {
    url = new URL(address)
  } catch {
    throw new Error(`Outline gave an upload address that is not a URL: ${address}`)
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error(`Outline gave an upload address that is not http or https: ${url.protocol}`)
  }
  return url
}

function requestOf(
  target: UploadTarget,
  file: UploadFile,
): Omit<UploadInit, "redirect" | "signal"> {
  const bytes = new Uint8Array(file.data)
  switch (target.mode) {
    case "post": {
      const form = new FormData()
      for (const [name, value] of Object.entries(target.form)) form.append(name, value)
      form.append("file", new Blob([bytes], { type: file.contentType }), file.name)
      return { method: "POST", headers: {}, body: form }
    }
    case "put":
      return { method: "PUT", headers: target.headers, body: bytes }
  }
}

const addressOf = (target: UploadTarget) => {
  switch (target.mode) {
    case "post":
      return target.uploadUrl
    case "put":
      return target.url
  }
}

export function createUploads(deps: UploadsDeps): Uploads {
  return {
    async send(target, file, signal) {
      const url = uploadAddress(deps.server, addressOf(target))
      const request = requestOf(target, file)
      const timeout = deps.deadline(UPLOAD_TIMEOUT_MS)
      let response: UploadResponse
      try {
        response = await deps.fetch(url.href, {
          ...request,
          redirect: "manual",
          signal: AbortSignal.any([signal, timeout]),
        })
      } catch (error) {
        if (timeout.aborted) {
          throw new Error(`the upload to ${url.host} did not finish within ${UPLOAD_TIMEOUT_MS} ms`)
        }
        throw new Error(
          `the upload to ${url.host} failed: ${error instanceof Error ? error.message : String(error)}`,
        )
      }
      if (response.status >= 200 && response.status < 300) return
      const answer = (await response.text()).slice(0, MAX_SHOWN_ANSWER).trim()
      throw new Error(
        `the upload to ${url.host} failed with HTTP ${response.status}${answer === "" ? "" : `: ${answer}`}`,
      )
    },
  }
}
