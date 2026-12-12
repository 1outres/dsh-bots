import type { CredentialHttp, OAuthAccess } from "@loutres/dsh-bot-core"
import type { McpHttpSender } from "@loutres/dsh-bot-core/mcp"
import { insufficientScopeText, NEEDS_SIGN_IN_TEXT } from "./texts"

export const MCP_CLIENT_INFO = { name: "dsh-bots", version: "1" } as const

export const MAX_RESPONSE_BYTES = 32 << 20

export const CALL_TIMEOUT_MS = 120_000

export const START_TIMEOUT_MS = 60_000

export const LIST_TIMEOUT_MS = 30_000

export interface McpFetchResponse {
  readonly status: number
  readonly headers: { forEach(callback: (value: string, name: string) => void): void }
  readonly body: ReadableStream<Uint8Array> | null
}

export interface McpFetchInit {
  readonly method: string
  readonly headers: Record<string, string>
  readonly body?: Uint8Array<ArrayBuffer>
  readonly redirect: "manual"
  readonly signal: AbortSignal
}

export type McpFetch = (url: string, init: McpFetchInit) => Promise<McpFetchResponse>

const bodyOf = (body: ReadableStream<Uint8Array> | null, max: number) => async () => {
  if (body === null) return new Uint8Array(0)
  const reader = body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > max) {
      await reader.cancel()
      throw new Error(`the MCP server answered with a body longer than ${max} bytes`)
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(size)
  let at = 0
  for (const chunk of chunks) {
    bytes.set(chunk, at)
    at += chunk.byteLength
  }
  return bytes
}

const withoutContentType = (headers: Readonly<Record<string, string>>) =>
  Object.fromEntries(
    Object.entries(headers).filter(([name]) => name.toLowerCase() !== "content-type"),
  )

export function credentialSender(http: CredentialHttp): McpHttpSender {
  return {
    async send(request) {
      const response = await http.request({
        method: request.method,
        path: "",
        headers: withoutContentType(request.headers),
        ...(request.body === undefined
          ? {}
          : { body: { kind: "bytes", type: "application/json", data: request.body } }),
        maxResponseBytes: MAX_RESPONSE_BYTES,
        timeoutMs: request.timeoutMs,
        signal: request.signal,
      })
      return { status: response.status, headers: response.headers, body: response.body }
    },
  }
}

export function fetchSender(fetch: McpFetch, server: string): McpHttpSender {
  return {
    async send(request) {
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(request.timeoutMs)])
      const response = await fetch(server, {
        method: request.method,
        headers: { ...request.headers },
        ...(request.body === undefined
          ? {}
          : { body: new Uint8Array(request.body) as Uint8Array<ArrayBuffer> }),
        redirect: "manual",
        signal,
      })
      const headers: Record<string, string> = {}
      response.headers.forEach((value, name) => {
        headers[name.toLowerCase()] = value
      })
      const body = await bodyOf(response.body, MAX_RESPONSE_BYTES)()
      return { status: response.status, headers, body }
    },
  }
}

function challengeOf(headers: Readonly<Record<string, string>>): Map<string, string> {
  const entry = Object.entries(headers).find(([name]) => name.toLowerCase() === "www-authenticate")
  const value = entry?.[1] ?? ""
  const parameters = new Map<string, string>()
  const pattern = /([a-zA-Z_][a-zA-Z0-9_-]*)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^,\s]+))/g
  for (const match of value.matchAll(pattern)) {
    const name = match[1]
    if (name === undefined) continue
    parameters.set(name.toLowerCase(), match[2] ?? match[3] ?? "")
  }
  return parameters
}

function refuseInsufficientScope(response: {
  readonly status: number
  readonly headers: Readonly<Record<string, string>>
}): void {
  if (response.status !== 403) return
  const challenge = challengeOf(response.headers)
  if (challenge.get("error") !== "insufficient_scope") return
  throw new Error(insufficientScopeText(challenge.get("scope")))
}

const authorized = (
  headers: Readonly<Record<string, string>>,
  token: string,
): Record<string, string> => ({
  ...headers,
  authorization: `Bearer ${token}`,
})

export function oauthSender(access: OAuthAccess, base: McpHttpSender): McpHttpSender {
  return {
    async send(request) {
      const first = await base.send({
        ...request,
        headers: authorized(request.headers, await access.token()),
      })
      if (first.status !== 401) {
        refuseInsufficientScope(first)
        return first
      }
      const refreshed = await access.token({ refresh: true })
      const second = await base.send({
        ...request,
        headers: authorized(request.headers, refreshed),
      })
      if (second.status !== 401) {
        refuseInsufficientScope(second)
        return second
      }
      await access.reject(NEEDS_SIGN_IN_TEXT)
      throw new Error(NEEDS_SIGN_IN_TEXT.en)
    },
  }
}
