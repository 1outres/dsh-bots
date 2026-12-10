import {
  contentPathOf,
  SPACE_FORWARDED_PREFIX,
  SPACE_LIMITS,
  SPACE_SANDBOX,
  SPACE_VIEWER_HEADER,
  SPACE_WS_PATH,
  type SpaceViewer,
  wrapperPathOf,
} from "../../shared/spaces"

export type SpaceHeaders = Readonly<Record<string, string>>

const HOST =
  /^(?:[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*|\[[0-9A-Fa-f:.]+\])(?::[0-9]{1,5})?$/

export function hostSourceOf(host: string | undefined): string | undefined {
  if (host === undefined) return undefined
  const trimmed = host.trim()
  return trimmed.length > 0 && trimmed.length <= 255 && HOST.test(trimmed) ? trimmed : undefined
}

const COMMON: SpaceHeaders = {
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
}

const NO_STORE: SpaceHeaders = { ...COMMON, "Cache-Control": "no-store" }

const CORS: SpaceHeaders = { "Access-Control-Allow-Origin": "*" }

const JSON_TYPE = "application/json; charset=utf-8"

const PLAIN_TYPE = "text/plain; charset=utf-8"

export const contentSource = (host: string, token: string) => `${host}${contentPathOf(token)}`

export const websocketSource = (host: string) => `${host}${SPACE_WS_PATH}`

export function contentPolicy(host: string, token: string): string {
  const base = contentSource(host, token)
  return [
    `sandbox ${SPACE_SANDBOX}`,
    `default-src ${base} https: http: data: blob:`,
    `script-src ${base} https: http: data: blob: 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval'`,
    `style-src ${base} https: http: data: blob: 'unsafe-inline'`,
    `img-src ${base} https: http: data: blob:`,
    `font-src ${base} https: http: data:`,
    `media-src ${base} https: http: data: blob:`,
    `connect-src ${base} ${websocketSource(host)} https: http: data: blob: wss: ws:`,
    `form-action ${base} https: http:`,
    `frame-src ${base} https: http: data: blob:`,
    `worker-src ${base} blob: https:`,
    "object-src 'none'",
    `base-uri ${base}`,
    "frame-ancestors 'self'",
  ].join("; ")
}

export function wrapperPolicy(host: string, token: string, scriptHash: string): string {
  return [
    "default-src 'none'",
    `frame-src ${contentSource(host, token)}`,
    "img-src data:",
    "style-src 'unsafe-inline'",
    `script-src 'sha256-${scriptHash}'`,
    `connect-src ${host}${wrapperPathOf(token)}_wrap/`,
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ")
}

export const RELAYED_RESPONSE_HEADERS: ReadonlySet<string> = new Set([
  "content-type",
  "content-encoding",
  "content-disposition",
  "etag",
  "last-modified",
  "vary",
  "accept-ranges",
  "content-range",
  "allow",
  "retry-after",
  "www-authenticate",
  "x-accel-buffering",
  "location",
])

export const RELAYED_UPGRADE_HEADERS: ReadonlySet<string> = new Set([
  "upgrade",
  "connection",
  "sec-websocket-accept",
  "sec-websocket-protocol",
  "sec-websocket-extensions",
])

const DROPPED_REQUEST_HEADERS: ReadonlySet<string> = new Set([
  "cookie",
  "authorization",
  "proxy-authorization",
  "host",
  "expect",
  "x-dsh-space-viewer",
  "x-forwarded-prefix",
])

const HOP_BY_HOP: ReadonlySet<string> = new Set([
  "connection",
  "keep-alive",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
])

const clean = (value: string) => !/\p{Cc}/u.test(value)

const prefixedLocation = (prefix: string, value: string) =>
  value.startsWith("/") ? `${prefix}${value.slice(1)}` : value

function allowlisted(
  headers: readonly (readonly [string, string])[],
  allowed: ReadonlySet<string>,
  prefix?: string,
): [string, string][] {
  const kept = new Map<string, string[]>()
  for (const [name, value] of headers) {
    const key = name.toLowerCase()
    if (!allowed.has(key) || !clean(value)) continue
    const values = kept.get(key) ?? []
    values.push(
      key === "location" && prefix !== undefined ? prefixedLocation(prefix, value) : value,
    )
    kept.set(key, values)
  }
  return [...kept].map(([name, values]) => [name, values.join(", ")])
}

export function responseHeadersTooLarge(headers: readonly (readonly [string, string])[]): boolean {
  if (headers.length > SPACE_LIMITS.relayResponseHeaders) return true
  let bytes = 0
  for (const [name, value] of headers) bytes += name.length + value.length + 4
  return bytes > SPACE_LIMITS.relayResponseHeaderBytes
}

export function relayedContentHeaders(
  host: string,
  token: string,
  headers: readonly (readonly [string, string])[],
): SpaceHeaders {
  return {
    ...COMMON,
    ...CORS,
    "Content-Security-Policy": contentPolicy(host, token),
    "Cache-Control": "no-cache",
    ...Object.fromEntries(allowlisted(headers, RELAYED_RESPONSE_HEADERS, contentPathOf(token))),
  }
}

export const relayedUpgradeHeaders = (
  headers: readonly (readonly [string, string])[],
): readonly (readonly [string, string])[] => allowlisted(headers, RELAYED_UPGRADE_HEADERS)

const requestHeader = (headers: readonly (readonly [string, string])[], name: string) =>
  headers.find(([key]) => key.toLowerCase() === name)?.[1]

export function relayRequestHeaders(
  headers: readonly (readonly [string, string])[],
  viewer: SpaceViewer,
  prefix: string,
  port: number,
): [string, string][] {
  return [
    ...headers
      .filter(([name, value]) => {
        const key = name.toLowerCase()
        return !DROPPED_REQUEST_HEADERS.has(key) && !HOP_BY_HOP.has(key) && clean(value)
      })
      .map(([name, value]) => [name, value] as [string, string]),
    ["host", `127.0.0.1:${port}`],
    [SPACE_VIEWER_HEADER, viewer],
    [SPACE_FORWARDED_PREFIX, prefix],
  ]
}

export function relayUpgradeRequestHeaders(
  headers: readonly (readonly [string, string])[],
  viewer: SpaceViewer,
  prefix: string,
  port: number,
): [string, string][] {
  return [
    ...headers
      .filter(([name, value]) => {
        const key = name.toLowerCase()
        if (DROPPED_REQUEST_HEADERS.has(key) || !clean(value)) return false
        return !HOP_BY_HOP.has(key) || key === "connection" || key === "upgrade"
      })
      .map(([name, value]) => [name, value] as [string, string]),
    ["host", `127.0.0.1:${port}`],
    [SPACE_VIEWER_HEADER, viewer],
    [SPACE_FORWARDED_PREFIX, prefix],
  ]
}

export const requestContentLength = (
  headers: readonly (readonly [string, string])[],
): number | undefined => {
  const value = requestHeader(headers, "content-length")
  if (value === undefined || !/^[0-9]+$/.test(value.trim())) return undefined
  return Number(value.trim())
}

export const headerValue = (
  headers: readonly (readonly [string, string])[],
  name: string,
): string | undefined => requestHeader(headers, name)

export function contentHeaders(
  host: string,
  token: string,
  headers: readonly (readonly [string, string])[],
): SpaceHeaders {
  return relayedContentHeaders(host, token, headers)
}

export function runtimeHeaders(host: string, token: string): SpaceHeaders {
  return {
    ...NO_STORE,
    ...CORS,
    "Content-Security-Policy": contentPolicy(host, token),
    "Content-Type": "text/javascript; charset=utf-8",
  }
}

export const apiHeaders = (): SpaceHeaders => ({ ...NO_STORE, ...CORS, "Content-Type": JSON_TYPE })

export const streamHeaders = (): SpaceHeaders => ({
  ...NO_STORE,
  ...CORS,
  "Content-Type": "text/event-stream; charset=utf-8",
  "X-Accel-Buffering": "no",
})

const PREFLIGHT_METHODS = "GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS"

const requestedHeadersOf = (requested: string | undefined): string => {
  if (requested === undefined) return "*"
  const value = requested.trim()
  if (value === "" || !clean(value)) return "*"
  return value
}

export const preflightHeaders = (requestedHeaders?: string): SpaceHeaders => ({
  ...NO_STORE,
  ...CORS,
  "Access-Control-Allow-Methods": PREFLIGHT_METHODS,
  "Access-Control-Allow-Headers": requestedHeadersOf(requestedHeaders),
  "Access-Control-Max-Age": "600",
})

export const notFoundHeaders = (): SpaceHeaders => ({
  ...NO_STORE,
  ...CORS,
  "Content-Type": JSON_TYPE,
})

export const plainHeaders = (): SpaceHeaders => ({
  ...NO_STORE,
  "Content-Type": PLAIN_TYPE,
})

export const apiPlainHeaders = (): SpaceHeaders => ({
  ...NO_STORE,
  ...CORS,
  "Content-Type": PLAIN_TYPE,
})

export function wrapperHeaders(host: string, token: string, scriptHash: string): SpaceHeaders {
  return {
    ...NO_STORE,
    "Content-Security-Policy": wrapperPolicy(host, token, scriptHash),
    "Content-Type": "text/html; charset=utf-8",
  }
}

export const wrapperStreamHeaders = (): SpaceHeaders => ({
  ...NO_STORE,
  "Content-Type": "text/event-stream; charset=utf-8",
  "X-Accel-Buffering": "no",
})

export const MAX_REQUEST_BYTES = SPACE_LIMITS.requestBytes
