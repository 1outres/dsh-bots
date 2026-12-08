import type {
  ConnectorJson,
  CredentialHttp,
  CredentialRequest,
  CredentialResponse,
} from "@1outres/dsh-bot-core"
import { RedmineError, type RedmineFailure } from "./failure"

export const MAX_ANSWER_BYTES = 32 * 1024 * 1024
export const CALL_TIMEOUT_MS = 30_000

export type RedmineQuery = Readonly<Record<string, string>>

export type RedmineBody =
  | { readonly kind: "json"; readonly value: ConnectorJson }
  | { readonly kind: "bytes"; readonly type: string; readonly data: Uint8Array }

export interface RedmineRequest {
  readonly method: "GET" | "POST" | "PUT" | "DELETE"
  readonly path: string
  readonly query?: RedmineQuery
  readonly body?: RedmineBody
}

export type RedmineAnswer =
  | { readonly kind: "answer"; readonly value: unknown }
  | { readonly kind: "empty" }

export interface RedmineDownload {
  readonly body: Uint8Array
  readonly truncated: boolean
}

export interface RedmineApi {
  call(request: RedmineRequest, signal: AbortSignal): Promise<RedmineAnswer>
  download(path: string, maxBytes: number, signal: AbortSignal): Promise<RedmineDownload>
}

const NO_CONTENT = 204

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

function jsonOf(body: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(body))
  } catch {
    return undefined
  }
}

function messagesOf(value: unknown): readonly string[] {
  if (!isRecord(value) || !Array.isArray(value.errors)) return []
  return value.errors.filter((entry): entry is string => typeof entry === "string")
}

function retryAfterOf(headers: Readonly<Record<string, string>>): number | undefined {
  const value = headers["retry-after"]
  return value !== undefined && /^\d+$/.test(value.trim()) ? Number(value.trim()) : undefined
}

function statusFailure(response: CredentialResponse): RedmineFailure | undefined {
  const { status } = response
  if (status >= 300 && status < 400) {
    return { kind: "redirected", status, location: response.headers.location }
  }
  if (status === 401) return { kind: "rejected", status }
  if (status === 403) return { kind: "forbidden", status }
  if (status === 404) return { kind: "not-found", status }
  if (status === 409) return { kind: "conflict", status }
  return undefined
}

function failureOf(response: CredentialResponse, value: unknown): RedmineFailure {
  const { status } = response
  if (status === 422) {
    const messages = messagesOf(value)
    return messages.length === 0
      ? { kind: "unreadable", status }
      : { kind: "invalid", status, messages }
  }
  if (status === 429 || status === 503) {
    return { kind: "limited", status, retryAfterSeconds: retryAfterOf(response.headers) }
  }
  const messages = messagesOf(value)
  if (messages.length > 0) return { kind: "failed", status, messages }
  return { kind: "unreadable", status }
}

function errorOf(response: CredentialResponse): RedmineFailure {
  return (
    statusFailure(response) ??
    (response.truncated
      ? { kind: "too-large", limit: MAX_ANSWER_BYTES }
      : failureOf(response, jsonOf(response.body)))
  )
}

function requestOf(request: RedmineRequest, signal: AbortSignal): CredentialRequest {
  return {
    method: request.method,
    path: request.path,
    ...(request.query === undefined ? {} : { query: request.query }),
    headers: { accept: "application/json" },
    ...(request.body === undefined ? {} : { body: request.body }),
    maxResponseBytes: MAX_ANSWER_BYTES,
    timeoutMs: CALL_TIMEOUT_MS,
    signal,
  }
}

export function replyOf(path: string, response: CredentialResponse): RedmineAnswer {
  const { status } = response
  const failure = statusFailure(response)
  if (failure !== undefined) throw new RedmineError(failure)
  if (status === NO_CONTENT) return { kind: "empty" }
  if (response.truncated) {
    throw new RedmineError({ kind: "too-large", limit: MAX_ANSWER_BYTES })
  }
  const value = jsonOf(response.body)
  if (status < 200 || status >= 300) throw new RedmineError(errorOf(response))
  if (value === undefined) {
    throw new RedmineError({ kind: "unexpected", path, problem: "it is not JSON" })
  }
  return { kind: "answer", value }
}

export function downloadOf(response: CredentialResponse): RedmineDownload {
  const failure = statusFailure(response)
  if (failure !== undefined) throw new RedmineError(failure)
  if (response.status < 200 || response.status >= 300) {
    throw new RedmineError(errorOf(response))
  }
  return { body: response.body, truncated: response.truncated }
}

export function createRedmineApi(http: CredentialHttp): RedmineApi {
  return {
    async call(request, signal) {
      return replyOf(request.path, await http.request(requestOf(request, signal)))
    },
    async download(path, maxBytes, signal) {
      return downloadOf(
        await http.request({
          method: "GET",
          path,
          headers: { accept: "application/octet-stream" },
          maxResponseBytes: maxBytes,
          timeoutMs: CALL_TIMEOUT_MS,
          signal,
        }),
      )
    },
  }
}
