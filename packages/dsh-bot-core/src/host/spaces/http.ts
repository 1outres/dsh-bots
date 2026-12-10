import type { Duplex } from "node:stream"
import {
  contentPathOf,
  SPACE_LIMITS,
  SPACE_WS_PATH,
  type SpaceJson,
  type SpacePageError,
  type SpacePageErrorCode,
  type SpaceViewer,
} from "../../shared/spaces"
import type { ResolvedAccess, SpaceAccess } from "./access"
import type { SpaceEvents } from "./events"
import { parseSpaceEvent } from "./events"
import {
  apiHeaders,
  apiPlainHeaders,
  headerValue,
  hostSourceOf,
  MAX_REQUEST_BYTES,
  notFoundHeaders,
  plainHeaders,
  preflightHeaders,
  relayedContentHeaders,
  responseHeadersTooLarge,
  runtimeHeaders,
  type SpaceHeaders,
  streamHeaders,
  wrapperHeaders,
  wrapperStreamHeaders,
} from "./headers"
import type { SpaceKv } from "./kv"
import type { LiveChannel, LiveSink, SpaceLive } from "./live"
import { isDocumentPath, relayDecodedPath, relayPath, requestedPath } from "./paths"
import type { SpaceRelays } from "./relays"
import { spaceRuntime } from "./runtime"
import type { SpaceSources } from "./sources"
import { WRAPPER_TEXTS, wrapperLanguage } from "./texts"
import type { SpaceUpgradeConnection, SpaceUpgrades } from "./upgrades"
import { wrapperHtml } from "./wrapper"

export interface SpaceHttpRequest {
  readonly method: string
  readonly path: string
  readonly query: URLSearchParams
  header(name: string): string | undefined
  headers(): readonly (readonly [string, string])[]
  readonly body: ReadableStream<Uint8Array> | null
  readonly signal: AbortSignal
}

export type SpaceHttpResponse =
  | {
      readonly kind: "body"
      readonly status: number
      readonly headers: SpaceHeaders
      readonly body: Uint8Array | ReadableStream<Uint8Array> | null
    }
  | {
      readonly kind: "stream"
      readonly headers: SpaceHeaders
      attach(sink: LiveSink): (() => void) | undefined
    }

export interface SpaceUpgradeAttempt {
  readonly token: string
  readonly path: string
  readonly query: URLSearchParams
  readonly headers: readonly (readonly [string, string])[]
  readonly signal: AbortSignal
}

export type SpaceUpgradeResult =
  | { readonly kind: "upgraded" }
  | { readonly kind: "refused"; readonly status: number; readonly message: string }

export interface SpaceHttpDeps {
  readonly access: Pick<SpaceAccess, "resolve">
  readonly sources: Pick<SpaceSources, "serve" | "upgrade">
  readonly kv: Pick<SpaceKv, "get" | "list" | "writable" | "fromPage">
  readonly events: Pick<SpaceEvents, "accept">
  readonly live: Pick<SpaceLive, "open" | "count">
  readonly upgrades: Pick<SpaceUpgrades, "count" | "open">
  readonly relays: Pick<SpaceRelays, "count" | "open">
  readonly liveLimit: number
  bot(botId: string): { readonly name: string } | undefined
  avatar(botId: string): Promise<string>
  readonly wrapperScriptHash: string
  now(): number
  later(ms: number, run: () => void): () => void
}

const encoder = new TextEncoder()

const body = (status: number, headers: SpaceHeaders, text: string | null): SpaceHttpResponse => ({
  kind: "body",
  status,
  headers,
  body: text === null ? null : encoder.encode(text),
})

const json = (status: number, value: unknown) => body(status, apiHeaders(), JSON.stringify(value))

const failure = (status: number, error: SpacePageErrorCode, message: string) =>
  json(status, { error, message } satisfies SpacePageError)

const NOT_FOUND = () =>
  body(404, notFoundHeaders(), JSON.stringify({ error: "space/not-found", message: "not found" }))

const notAllowed = (allow: string) =>
  body(405, { ...plainHeaders(), Allow: allow }, "method not allowed")

const apiNotAllowed = (allow: string) =>
  body(405, { ...apiPlainHeaders(), Allow: allow }, "method not allowed")

const decoder = new TextDecoder("utf-8", { fatal: true })

type Parsed =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly tooLarge: boolean; readonly response: SpaceHttpResponse }

async function readAll(
  stream: ReadableStream<Uint8Array> | null,
  maxBytes: number,
): Promise<Uint8Array | undefined> {
  if (stream === null) return new Uint8Array(0)
  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const next = await reader.read()
    if (next.done) break
    size += next.value.length
    if (size > maxBytes) {
      await reader.cancel().catch(() => {})
      return undefined
    }
    chunks.push(next.value)
  }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.length
  }
  return bytes
}

async function jsonBody(request: SpaceHttpRequest, maxBytes: number): Promise<Parsed> {
  const type = request.header("content-type")?.split(";")[0]?.trim().toLowerCase()
  if (type !== "application/json") {
    return {
      ok: false,
      tooLarge: false,
      response: failure(415, "space/bad-request", "send application/json"),
    }
  }
  const bytes = await readAll(request.body, maxBytes)
  if (bytes === undefined) {
    return {
      ok: false,
      tooLarge: true,
      response: failure(413, "space/too-large", "the request is too large"),
    }
  }
  try {
    return { ok: true, value: JSON.parse(decoder.decode(bytes)) }
  } catch {
    return {
      ok: false,
      tooLarge: false,
      response: failure(400, "space/bad-request", "the body is not JSON"),
    }
  }
}

const bodyLimit = (viewer: SpaceViewer, publicBytes: number) =>
  viewer === "public" ? publicBytes + SPACE_LIMITS.requestEnvelopeBytes : MAX_REQUEST_BYTES

function countedBody(
  stream: ReadableStream<Uint8Array>,
  end: () => void,
  signal: AbortSignal,
): ReadableStream<Uint8Array> {
  const reader = stream.getReader()
  let done = false
  const finish = () => {
    if (done) return
    done = true
    signal.removeEventListener("abort", aborted)
    end()
  }
  const aborted = () => {
    void reader.cancel().catch(() => {})
    finish()
  }
  if (signal.aborted) aborted()
  else signal.addEventListener("abort", aborted, { once: true })
  return new ReadableStream({
    async pull(controller) {
      try {
        const next = await reader.read()
        if (next.done) {
          finish()
          controller.close()
          return
        }
        controller.enqueue(next.value)
      } catch (error) {
        finish()
        controller.error(error)
      }
    },
    cancel(reason) {
      finish()
      return reader.cancel(reason)
    },
  })
}

export function createSpaceHttp(deps: SpaceHttpDeps) {
  const stream = (
    access: ResolvedAccess,
    channel: LiveChannel,
    headers: SpaceHeaders,
  ): SpaceHttpResponse => {
    if (deps.live.count(access.spaceId) >= deps.liveLimit) {
      return failure(503, "space/unavailable", "too many pages of this Space are open")
    }
    return {
      kind: "stream",
      headers,
      attach: (sink) =>
        deps.live.open({
          spaceId: access.spaceId,
          botId: access.space.botId,
          viewer: access.viewer,
          access: access.hash,
          channel,
          sink,
        }),
    }
  }

  const api = async (
    request: SpaceHttpRequest,
    access: ResolvedAccess,
    host: string,
    token: string,
    rest: string,
  ): Promise<SpaceHttpResponse> => {
    const { space, spaceId, viewer } = access
    if (request.method === "OPTIONS") {
      return body(204, preflightHeaders(request.header("access-control-request-headers")), null)
    }
    switch (rest) {
      case "space.js": {
        if (request.method !== "GET") return apiNotAllowed("GET")
        return body(
          200,
          runtimeHeaders(host, token),
          spaceRuntime({
            viewer,
            revision: space.source.kind === "snapshot" ? (space.source.revision ?? 0) : 0,
            writable: deps.kv.writable(space, viewer),
            token,
            websocketPath: SPACE_WS_PATH,
          }),
        )
      }
      case "kv": {
        if (request.method === "GET") {
          const key = request.query.get("key")
          if (key !== null) {
            const value = deps.kv.get(spaceId, key)
            return value === undefined
              ? failure(404, "space/not-found", "no such key")
              : json(200, { value })
          }
          return json(200, deps.kv.list(spaceId, request.query.get("prefix") ?? ""))
        }
        if (request.method !== "POST") return apiNotAllowed("GET, POST, OPTIONS")
        const parsed = await jsonBody(request, bodyLimit(viewer, SPACE_LIMITS.kvVisitorValueBytes))
        if (!parsed.ok) return parsed.response
        const outcome = await deps.kv.fromPage(space, viewer, parsed.value)
        return outcome.ok
          ? json(200, { ok: true })
          : failure(outcome.status, outcome.code, outcome.message)
      }
      case "events": {
        if (request.method !== "POST") return apiNotAllowed("POST, OPTIONS")
        const parsed = await jsonBody(request, bodyLimit(viewer, SPACE_LIMITS.publicEventDataBytes))
        if (!parsed.ok) {
          return parsed.tooLarge
            ? json(200, { accepted: false, reason: "too-large" })
            : parsed.response
        }
        const event = parseSpaceEvent(parsed.value)
        if (!event.ok) {
          return event.reason === "too-large"
            ? json(200, { accepted: false, reason: "too-large" })
            : failure(400, "space/bad-request", event.message)
        }
        return json(200, deps.events.accept(space, viewer, event.name, event.data as SpaceJson))
      }
      case "live":
        if (request.method !== "GET") return apiNotAllowed("GET")
        return stream(access, "page", streamHeaders())
      default:
        return NOT_FOUND()
    }
  }

  const relay = async (
    request: SpaceHttpRequest,
    access: ResolvedAccess,
    host: string,
    token: string,
    rest: string,
  ): Promise<SpaceHttpResponse> => {
    const path = relayPath(rest)
    if (path === undefined) return NOT_FOUND()
    if (request.header("sec-fetch-dest") === "document") return NOT_FOUND()
    if (request.method === "OPTIONS") {
      return body(204, preflightHeaders(request.header("access-control-request-headers")), null)
    }
    if (deps.relays.count(access.spaceId) >= SPACE_LIMITS.relayConnectionsPerSpace) {
      await request.body?.cancel().catch(() => {})
      return failure(429, "space/rate-limited", "too many requests of this Space are open")
    }
    const abort = new AbortController()
    const release = deps.relays.open({
      spaceId: access.spaceId,
      access: access.hash,
      viewer: access.viewer,
      expiresAt: access.expiresAt,
      close: () => abort.abort(),
    })
    let stopTimer: (() => void) | undefined
    let handedOff = false
    const end = () => {
      stopTimer?.()
      release()
    }
    if (access.expiresAt !== null) {
      stopTimer = deps.later(Math.max(access.expiresAt - deps.now(), 0), () => abort.abort())
    }
    try {
      const result = await deps.sources.serve({
        space: access.space,
        path,
        query: request.query.toString(),
        method: request.method,
        headers: request.headers(),
        body: request.body,
        viewer: access.viewer,
        prefix: contentPathOf(token),
        signal: AbortSignal.any([request.signal, abort.signal]),
      })
      switch (result.kind) {
        case "too-large":
          return failure(413, "space/too-large", "the request is too large")
        case "not-found":
          return NOT_FOUND()
        case "unavailable":
          return failure(503, "space/unavailable", result.reason)
        case "response": {
          if (responseHeadersTooLarge(result.headers)) {
            return failure(502, "space/unavailable", "the server sent too many response headers")
          }
          if (result.body === null) {
            return {
              kind: "body",
              status: result.status,
              headers: relayedContentHeaders(host, token, result.headers),
              body: null,
            }
          }
          handedOff = true
          return {
            kind: "body",
            status: result.status,
            headers: relayedContentHeaders(host, token, result.headers),
            body: countedBody(result.body, end, abort.signal),
          }
        }
      }
    } finally {
      if (!handedOff) {
        end()
        void request.body?.cancel().catch(() => {})
      }
    }
  }

  const content = async (
    request: SpaceHttpRequest,
    access: ResolvedAccess,
    host: string,
    token: string,
    rest: string,
  ): Promise<SpaceHttpResponse> => {
    if (access.space.source.kind === "environment-http") {
      return relay(request, access, host, token, rest)
    }
    if (request.method !== "GET" && request.method !== "HEAD") return notAllowed("GET, HEAD")
    const path = requestedPath(rest)
    if (path === undefined) return NOT_FOUND()
    const destination = request.header("sec-fetch-dest")
    if (destination === "document") return NOT_FOUND()
    if (isDocumentPath(path) && destination !== "iframe") return NOT_FOUND()
    const result = await deps.sources.serve({
      space: access.space,
      path,
      query: request.query.toString(),
      method: request.method,
      headers: request.headers(),
      body: request.body,
      viewer: access.viewer,
      prefix: contentPathOf(token),
      signal: request.signal,
    })
    switch (result.kind) {
      case "too-large":
        return failure(413, "space/too-large", "the request is too large")
      case "not-found":
        return NOT_FOUND()
      case "unavailable":
        return failure(503, "space/unavailable", result.reason)
      case "response":
        if (responseHeadersTooLarge(result.headers)) {
          return failure(502, "space/unavailable", "the server sent too many response headers")
        }
        return {
          kind: "body",
          status: result.status,
          headers: relayedContentHeaders(host, token, result.headers),
          body: result.body,
        }
    }
  }

  const wrapper = async (
    request: SpaceHttpRequest,
    access: ResolvedAccess,
    host: string,
    token: string,
    rest: string,
  ): Promise<SpaceHttpResponse> => {
    if (rest === "_wrap/live") {
      if (request.method !== "GET") return notAllowed("GET")
      return stream(access, "wrapper", wrapperStreamHeaders())
    }
    if (rest !== "") return NOT_FOUND()
    if (request.method !== "GET") return notAllowed("GET")
    const bot = deps.bot(access.space.botId)
    if (bot === undefined) return NOT_FOUND()
    const texts = WRAPPER_TEXTS[wrapperLanguage(request.header("accept-language"))]
    return body(
      200,
      wrapperHeaders(host, token, deps.wrapperScriptHash),
      wrapperHtml({
        token,
        botName: bot.name,
        title: access.space.title,
        avatarDataUrl: await deps.avatar(access.space.botId),
        texts,
      }),
    )
  }

  const refused = (status: number, message: string): SpaceUpgradeResult => ({
    kind: "refused",
    status,
    message,
  })

  return {
    async handle(request: SpaceHttpRequest): Promise<SpaceHttpResponse> {
      const match = /^\/bot-spaces\/([sv])\/([^/]+)\/(.*)$/.exec(request.path)
      if (match === null) return NOT_FOUND()
      const area = match[1]
      const token = match[2] ?? ""
      const rest = match[3] ?? ""
      const inApi = area === "s" && rest.startsWith("_dsh/")
      const host = hostSourceOf(request.header("host"))
      if (host === undefined) {
        return body(
          400,
          inApi ? apiPlainHeaders() : plainHeaders(),
          "the request has no usable Host header",
        )
      }
      const access = deps.access.resolve(token)
      if (access === undefined) return NOT_FOUND()
      if (area === "v") return wrapper(request, access, host, token, rest)
      if (inApi) return api(request, access, host, token, rest.slice("_dsh/".length))
      return content(request, access, host, token, rest)
    },
    async upgrade(
      attempt: SpaceUpgradeAttempt,
      client: Duplex,
      head: Uint8Array,
    ): Promise<SpaceUpgradeResult> {
      const host = hostSourceOf(headerValue(attempt.headers, "host"))
      if (host === undefined) return refused(400, "the request has no usable Host header")
      const access = deps.access.resolve(attempt.token)
      if (access === undefined) return refused(404, "not found")
      const path = relayDecodedPath(attempt.path)
      if (path === undefined) return refused(400, "the path is not valid")
      if (deps.upgrades.count(access.spaceId) >= SPACE_LIMITS.relayWebSocketsPerSpace) {
        return refused(503, "too many WebSockets of this Space are open")
      }
      let stopTimer: (() => void) | undefined
      const connection: SpaceUpgradeConnection = {
        spaceId: access.spaceId,
        access: access.hash,
        viewer: access.viewer,
        close: () => client.destroy(),
      }
      const release = deps.upgrades.open({ ...connection, expiresAt: access.expiresAt })
      client.once("close", () => {
        stopTimer?.()
        release()
      })
      if (access.expiresAt !== null) {
        stopTimer = deps.later(Math.max(access.expiresAt - deps.now(), 0), () => client.destroy())
      }
      try {
        const outcome = await deps.sources.upgrade(
          {
            space: access.space,
            path,
            query: attempt.query.toString(),
            headers: attempt.headers,
            viewer: access.viewer,
            prefix: contentPathOf(attempt.token),
            signal: attempt.signal,
          },
          client,
          head,
        )
        switch (outcome.kind) {
          case "upgraded":
            return { kind: "upgraded" }
          case "unavailable":
            return refused(503, outcome.reason)
          case "rejected":
            return refused(502, outcome.message)
          case "not-supported":
            return refused(501, "this Space has no WebSocket server")
        }
      } catch {
        client.destroy()
        return refused(502, "the WebSocket server failed")
      }
    },
  }
}
