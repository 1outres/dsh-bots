import { PassThrough } from "node:stream"
import { describe, expect, it, vi } from "vitest"
import {
  createSpaceHttp,
  type SpaceHttpDeps,
  type SpaceHttpRequest,
  type SpaceUpgradeAttempt,
} from "../src/host/spaces/http"
import { createSpaceRelays } from "../src/host/spaces/relays"
import { createSpaceUpgrades } from "../src/host/spaces/upgrades"
import { SPACE_LIMITS, SPACE_WS_PATH, type SpaceRecord, spaceIdOf } from "../src/shared/spaces"
import type {
  SpaceContentRequest,
  SpaceContentResult,
  SpaceSource,
  SpaceUpgradeRequest,
} from "../src/spaces-contract"
import { spaceRecord } from "./support/spaces"

const TOKEN = "A".repeat(43)
const ID = spaceIdOf("b1", "demo")

const record = (overrides: Partial<SpaceRecord> = {}): SpaceRecord =>
  spaceRecord({ kind: "environment-http", port: 3000 }, overrides)

const requestOf = (
  options: {
    readonly method?: string
    readonly rest?: string
    readonly headers?: readonly (readonly [string, string])[]
    readonly body?: ReadableStream<Uint8Array> | null
    readonly query?: URLSearchParams
    readonly path?: string
  } = {},
): SpaceHttpRequest => {
  const headers = [["host", "dsh.example"], ...(options.headers ?? [])] as readonly (readonly [
    string,
    string,
  ])[]
  return {
    method: options.method ?? "GET",
    path: options.path ?? `/bot-spaces/s/${TOKEN}/${options.rest ?? ""}`,
    query: options.query ?? new URLSearchParams(),
    header: (name) => headers.find(([key]) => key === name)?.[1],
    headers: () => headers,
    body: options.body ?? null,
    signal: new AbortController().signal,
  }
}

const bodyOf = async (body: Uint8Array | ReadableStream<Uint8Array> | null): Promise<string> => {
  if (body === null) return ""
  if (body instanceof Uint8Array) return new TextDecoder().decode(body)
  return new Response(body).text()
}

function scene(
  result: SpaceContentResult | (() => SpaceContentResult | Promise<SpaceContentResult>),
  options: {
    readonly space?: SpaceRecord
    readonly upgrade?: SpaceSource["upgrade"]
    readonly expiresAt?: number | null
    readonly later?: (ms: number, run: () => void) => () => void
  } = {},
) {
  const space = options.space ?? record()
  const upgrades = createSpaceUpgrades()
  const relays = createSpaceRelays()
  const serve = vi.fn(
    async (): Promise<SpaceContentResult> =>
      typeof result === "function" ? await result() : result,
  )
  const http = createSpaceHttp({
    access: {
      resolve: (token) =>
        token === TOKEN
          ? {
              spaceId: ID,
              space,
              kind: "frame",
              viewer: "owner",
              hash: "hash",
              expiresAt: options.expiresAt ?? null,
            }
          : undefined,
    },
    sources: {
      serve,
      upgrade: options.upgrade ?? (async () => ({ kind: "not-supported" as const })),
    },
    kv: {
      get: () => undefined,
      list: () => ({ entries: [], truncated: false }),
      writable: () => false,
      fromPage: async () => ({ ok: true, value: { set: 0, deleted: 0 } }),
    } as unknown as SpaceHttpDeps["kv"],
    events: { accept: () => ({ accepted: true }) } as unknown as SpaceHttpDeps["events"],
    live: { open: () => undefined, count: () => 0 },
    upgrades,
    relays,
    liveLimit: 10,
    bot: () => ({ name: "Bot" }),
    avatar: async () => "data:image/png;base64,AA",
    wrapperScriptHash: "H",
    now: () => 0,
    later: options.later ?? (() => () => {}),
  })
  return { http, serve, upgrades, relays, space }
}

const response = (
  status = 200,
  headers: readonly (readonly [string, string])[] = [],
  body: ReadableStream<Uint8Array> | null = null,
): SpaceContentResult => ({ kind: "response", status, headers, body })

describe("the relay of an environment Space", () => {
  it("passes every method, status and the query to the source", async () => {
    for (const status of [200, 201, 204, 304, 404, 500]) {
      const { http } = scene(response(status))
      const result = await http.handle(
        requestOf({ rest: "app", query: new URLSearchParams("a=1") }),
      )
      expect(result.kind).toBe("body")
      if (result.kind !== "body") continue
      expect(result.status).toBe(status)
    }
    for (const method of ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"]) {
      const { http, serve } = scene(response())
      await http.handle(requestOf({ method, rest: "app", query: new URLSearchParams("a=1") }))
      const [received] = serve.mock.calls[serve.mock.calls.length - 1] as unknown as [
        SpaceContentRequest,
      ]
      expect(received.method).toBe(method)
      expect(received.path).toBe("app")
      expect(received.query).toBe("a=1")
      expect(received.viewer).toBe("owner")
      expect(received.prefix).toBe(`/bot-spaces/s/${TOKEN}/`)
    }
  })

  it("lets only the allow-listed upstream headers out and rewrites a root-relative Location", async () => {
    const { http } = scene(
      response(200, [
        ["content-type", "text/css"],
        ["etag", '"x"'],
        ["x-accel-buffering", "no"],
        ["set-cookie", "a=b"],
        ["content-security-policy", "default-src *"],
        ["access-control-allow-origin", "*"],
        ["location", "/login"],
        ["content-length", "10"],
      ]),
    )
    const result = await http.handle(requestOf({ rest: "app" }))
    expect(result.kind).toBe("body")
    if (result.kind !== "body") return
    expect(result.headers).toMatchObject({
      "content-type": "text/css",
      etag: '"x"',
      "x-accel-buffering": "no",
      location: `/bot-spaces/s/${TOKEN}/login`,
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-cache",
    })
    expect(result.headers).not.toHaveProperty("set-cookie")
    expect(result.headers).not.toHaveProperty("content-security-policy")
    expect(result.headers).not.toHaveProperty("access-control-allow-origin")
    expect(result.headers).not.toHaveProperty("content-length")
    expect(result.headers["Content-Security-Policy"]).toContain(`/bot-spaces/s/${TOKEN}/`)
    expect(result.headers["Content-Security-Policy"]).toContain(SPACE_WS_PATH)
  })

  it("keeps an absolute Location as it is", async () => {
    const { http } = scene(response(302, [["location", "https://example.com/x"]]))
    const result = await http.handle(requestOf({ rest: "app" }))
    expect(result.kind === "body" ? result.headers.location : undefined).toBe(
      "https://example.com/x",
    )
  })

  it("refuses too many response headers with 502", async () => {
    const headers = Array.from(
      { length: SPACE_LIMITS.relayResponseHeaders + 1 },
      (_, index) => [`x-${index}`, "v"] as const,
    )
    const { http } = scene(response(200, headers))
    const result = await http.handle(requestOf({ rest: "app" }))
    expect(result.kind === "body" ? result.status : undefined).toBe(502)
  })

  it("refuses only a document and lets every other Sec-Fetch-Dest through", async () => {
    const { http, serve } = scene(response(200, [["content-type", "text/html"]]))
    expect(
      (await http.handle(requestOf({ rest: "", headers: [["sec-fetch-dest", "document"]] }))).kind,
    ).toBe("body")
    expect(serve).not.toHaveBeenCalled()
    expect((await http.handle(requestOf({ rest: "" }))).kind).toBe("body")
    expect(serve).toHaveBeenCalledTimes(1)
    expect((await http.handle(requestOf({ rest: "data.json" }))).kind).toBe("body")
    expect(serve).toHaveBeenCalledTimes(2)
    const iframe = await http.handle(
      requestOf({ rest: "app/", headers: [["sec-fetch-dest", "iframe"]] }),
    )
    expect(iframe.kind === "body" ? iframe.status : undefined).toBe(200)
    expect(
      (
        await http.handle(
          requestOf({ rest: "fragment.html", headers: [["sec-fetch-dest", "empty"]] }),
        )
      ).kind,
    ).toBe("body")
    for (const destination of ["empty", "script"]) {
      const result = await http.handle(
        requestOf({ rest: "app.js", headers: [["sec-fetch-dest", destination]] }),
      )
      expect(result.kind === "body" ? result.status : undefined).toBe(200)
    }
  })

  it("streams the response body without buffering it", async () => {
    const encoder = new TextEncoder()
    let pulled = 0
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1
        if (pulled > 2) {
          controller.close()
          return
        }
        controller.enqueue(encoder.encode(`event: n\ndata: ${pulled}\n\n`))
      },
    })
    const { http } = scene(response(200, [["content-type", "text/event-stream"]], stream))
    const result = await http.handle(requestOf({ rest: "sse" }))
    expect(result.kind === "body" ? result.status : undefined).toBe(200)
    if (result.kind !== "body") return
    expect(await bodyOf(result.body)).toBe("event: n\ndata: 1\n\nevent: n\ndata: 2\n\n")
  })

  it("answers a cross-origin preflight itself, before the source", async () => {
    const { http, serve } = scene(response(200, [["content-type", "text/plain"]]))
    const result = await http.handle(
      requestOf({
        method: "OPTIONS",
        rest: "app",
        headers: [
          ["origin", "null"],
          ["access-control-request-method", "DELETE"],
          ["access-control-request-headers", "x-custom, content-type"],
        ],
      }),
    )
    expect(result.kind).toBe("body")
    if (result.kind !== "body") return
    expect(result.status).toBe(204)
    expect(result.headers).toMatchObject({
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "x-custom, content-type",
    })
    expect(serve).not.toHaveBeenCalled()
  })

  it("lets a page call its own server from its opaque origin", async () => {
    const { http } = scene(response(200, [["content-type", "text/plain"]]))
    const result = await http.handle(requestOf({ rest: "data.json" }))
    expect(result.kind === "body" ? result.headers["Access-Control-Allow-Origin"] : undefined).toBe(
      "*",
    )
  })

  it("does not leak the relay count when a source fails", async () => {
    let failing = false
    const { http } = scene(async () => {
      if (failing) throw new Error("the source failed")
      return response()
    })
    for (let index = 0; index < SPACE_LIMITS.relayConnectionsPerSpace; index += 1) {
      failing = true
      await expect(http.handle(requestOf({ rest: "app" }))).rejects.toThrow("the source failed")
    }
    failing = false
    const result = await http.handle(requestOf({ rest: "app" }))
    expect(result.kind === "body" ? result.status : undefined).toBe(200)
  })

  it("cancels an unread request body when a relay is refused", async () => {
    const { http, relays } = scene(response(200, [], new ReadableStream({ start() {} })))
    for (let index = 0; index < SPACE_LIMITS.relayConnectionsPerSpace; index += 1) {
      relays.open({
        spaceId: ID,
        access: `h${index}`,
        viewer: "owner",
        expiresAt: null,
        close: () => {},
      })
    }
    const cancel = vi.fn()
    const result = await http.handle(
      requestOf({
        method: "POST",
        rest: "app",
        body: new ReadableStream({ start() {}, cancel }),
      }),
    )
    expect(result.kind === "body" ? result.status : undefined).toBe(429)
    expect(cancel).toHaveBeenCalled()
  })

  it("closes an open relay when its access stops being valid", async () => {
    const { http, relays } = scene(() => response(200, [], new ReadableStream({ start() {} })))
    const result = await http.handle(requestOf({ rest: "app" }))
    expect(result.kind).toBe("body")
    if (result.kind !== "body" || result.body === null) return
    if (!(result.body instanceof ReadableStream)) return
    const reader = result.body.getReader()
    expect(relays.count(ID)).toBe(1)
    relays.close((relay) => relay.access === "hash")
    const next = await reader.read().then(
      () => true,
      () => true,
    )
    expect(next).toBe(true)
    expect(relays.count(ID)).toBe(0)
  })

  it("closes an open relay when its token expires", async () => {
    const timers: { run: () => void }[] = []
    const { http, relays } = scene(() => response(200, [], new ReadableStream({ start() {} })), {
      expiresAt: 1_000,
      later(_ms, run) {
        timers.push({ run })
        return () => {}
      },
    })
    const result = await http.handle(requestOf({ rest: "app" }))
    expect(result.kind).toBe("body")
    if (result.kind !== "body" || result.body === null) return
    if (!(result.body instanceof ReadableStream)) return
    const reader = result.body.getReader()
    timers[0]?.run()
    const next = await reader.read().then(
      () => true,
      () => true,
    )
    expect(next).toBe(true)
    await new Promise((done) => setImmediate(done))
    expect(relays.count(ID)).toBe(0)
  })

  it("refuses more than the allowed open relays with 429", async () => {
    const { http, relays } = scene(() => response(200, [], new ReadableStream({ start() {} })))
    for (let index = 0; index < SPACE_LIMITS.relayConnectionsPerSpace; index += 1) {
      const result = await http.handle(requestOf({ rest: "app" }))
      expect(result.kind === "body" ? result.status : undefined).toBe(200)
    }
    expect(relays.count(ID)).toBe(SPACE_LIMITS.relayConnectionsPerSpace)
    const result = await http.handle(requestOf({ rest: "app" }))
    expect(result.kind === "body" ? result.status : undefined).toBe(429)
  })

  it("returns 503 with the reason when the source is unavailable", async () => {
    const { http } = scene({ kind: "unavailable", reason: "nothing is listening on port 3000" })
    const result = await http.handle(requestOf({ rest: "app" }))
    expect(result.kind).toBe("body")
    if (result.kind !== "body") return
    expect(result.status).toBe(503)
    expect(await bodyOf(result.body)).toContain("nothing is listening on port 3000")
  })
})

describe("the WebSocket relay", () => {
  it("answers a bad token with 404 and a bad path with 400", async () => {
    const { http } = scene(response(), { upgrade: async () => ({ kind: "upgraded" as const }) })
    const attempt = (token: string, path: string): SpaceUpgradeAttempt => ({
      token,
      path,
      query: new URLSearchParams(),
      headers: [["host", "dsh.example"]],
      signal: new AbortController().signal,
    })
    const badToken = await http.upgrade(
      attempt("B".repeat(43), "ws"),
      new PassThrough(),
      new Uint8Array(),
    )
    expect(badToken).toEqual({ kind: "refused", status: 404, message: "not found" })
    for (const path of ["../x", "/x", "_dsh/kv"]) {
      const badPath = await http.upgrade(attempt(TOKEN, path), new PassThrough(), new Uint8Array())
      expect(badPath).toEqual({
        kind: "refused",
        status: 400,
        message: "the path is not valid",
      })
    }
  })

  it("refuses an upgrade without a usable Host header", async () => {
    const { http } = scene(response(), {
      upgrade: async () => ({ kind: "upgraded" as const }),
    })
    const result = await http.upgrade(
      {
        token: TOKEN,
        path: "ws",
        query: new URLSearchParams(),
        headers: [],
        signal: new AbortController().signal,
      },
      new PassThrough(),
      new Uint8Array(),
    )
    expect(result).toEqual({
      kind: "refused",
      status: 400,
      message: "the request has no usable Host header",
    })
  })

  it("answers 503 with the reason when the WebSocket server is unreachable", async () => {
    const { http } = scene(response(), {
      upgrade: async () => ({ kind: "unavailable", reason: "nothing is listening on port 3000" }),
    })
    const result = await http.upgrade(
      {
        token: TOKEN,
        path: "ws",
        query: new URLSearchParams(),
        headers: [["host", "dsh.example"]],
        signal: new AbortController().signal,
      },
      new PassThrough(),
      new Uint8Array(),
    )
    expect(result).toEqual({
      kind: "refused",
      status: 503,
      message: "nothing is listening on port 3000",
    })
  })

  it("answers 502 with the reason when the server refuses to upgrade", async () => {
    const { http } = scene(response(), {
      upgrade: async () => ({
        kind: "rejected",
        message: "the server answered 404 instead of upgrading",
      }),
    })
    const result = await http.upgrade(
      {
        token: TOKEN,
        path: "ws",
        query: new URLSearchParams(),
        headers: [["host", "dsh.example"]],
        signal: new AbortController().signal,
      },
      new PassThrough(),
      new Uint8Array(),
    )
    expect(result).toEqual({
      kind: "refused",
      status: 502,
      message: "the server answered 404 instead of upgrading",
    })
  })

  it("takes an already-decoded upgrade path as it is", async () => {
    const upgrade = vi.fn(async () => ({ kind: "upgraded" as const }))
    const { http } = scene(response(), { upgrade })
    for (const path of ["files/100%.txt", "a b", "a/b"]) {
      const result = await http.upgrade(
        {
          token: TOKEN,
          path,
          query: new URLSearchParams(),
          headers: [["host", "dsh.example"]],
          signal: new AbortController().signal,
        },
        new PassThrough(),
        new Uint8Array(),
      )
      expect(result.kind).toBe("upgraded")
    }
    expect(upgrade).toHaveBeenCalledTimes(3)
  })

  it("refuses a Space whose source has no WebSocket support with 501", async () => {
    const upgrades = createSpaceUpgrades()
    const http = createSpaceHttp({
      access: {
        resolve: () => ({
          spaceId: ID,
          space: spaceRecord({ kind: "snapshot", revision: 1 }),
          kind: "frame",
          viewer: "owner",
          hash: "h",
          expiresAt: null,
        }),
      },
      sources: {
        serve: async () => ({ kind: "not-found" }),
        upgrade: async () => ({ kind: "not-supported" }),
      },
      kv: {} as never,
      events: {} as never,
      live: { open: () => undefined, count: () => 0 },
      upgrades,
      relays: createSpaceRelays(),
      liveLimit: 1,
      bot: () => ({ name: "Bot" }),
      avatar: async () => "",
      wrapperScriptHash: "H",
      now: () => 0,
      later: () => () => {},
    })
    const result = await http.upgrade(
      {
        token: TOKEN,
        path: "ws",
        query: new URLSearchParams(),
        headers: [["host", "dsh.example"]],
        signal: new AbortController().signal,
      },
      new PassThrough(),
      new Uint8Array(),
    )
    expect(result).toEqual({
      kind: "refused",
      status: 501,
      message: "this Space has no WebSocket server",
    })
  })

  it("refuses more than the allowed WebSockets of a Space with 503", async () => {
    const { http, upgrades } = scene(response())
    for (let index = 0; index < SPACE_LIMITS.relayWebSocketsPerSpace; index += 1) {
      const close = vi.fn()
      upgrades.open({ spaceId: ID, access: `h${index}`, viewer: "owner", expiresAt: null, close })
    }
    const result = await http.upgrade(
      {
        token: TOKEN,
        path: "ws",
        query: new URLSearchParams(),
        headers: [["host", "dsh.example"]],
        signal: new AbortController().signal,
      },
      new PassThrough(),
      new Uint8Array(),
    )
    expect(result.kind).toBe("refused")
    expect(result.kind === "refused" ? result.status : undefined).toBe(503)
  })

  it("closes the socket when the token expires and when the Space stops being served", async () => {
    const timers: { run: () => void; cancelled: boolean }[] = []
    const { http, upgrades } = scene(response(), {
      upgrade: async () => ({ kind: "upgraded" as const }),
      expiresAt: 1_000,
      later(_ms, run) {
        const timer = { run, cancelled: false }
        timers.push(timer)
        return () => {
          timer.cancelled = true
        }
      },
    })
    const client = new PassThrough()
    const result = await http.upgrade(
      {
        token: TOKEN,
        path: "ws",
        query: new URLSearchParams(),
        headers: [["host", "dsh.example"]],
        signal: new AbortController().signal,
      },
      client,
      new Uint8Array(),
    )
    expect(result.kind).toBe("upgraded")
    expect(upgrades.count(ID)).toBe(1)
    timers[0]?.run()
    expect(client.destroyed).toBe(true)
    await new Promise((done) => setImmediate(done))
    expect(upgrades.count(ID)).toBe(0)
  })
})
