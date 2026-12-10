import type { Duplex } from "node:stream"
import type { BotEnvironmentTcp } from "../../internal"
import { SPACE_LIMITS, spaceIdOf } from "../../shared/spaces"
import type {
  SpaceContentRequest,
  SpaceContentResult,
  SpaceSource,
  SpaceUpgradeRequest,
  SpaceUpgradeResult,
} from "../../spaces-contract"
import {
  relayedUpgradeHeaders,
  relayRequestHeaders,
  relayUpgradeRequestHeaders,
  requestContentLength,
} from "./headers"

export interface EnvironmentHttpDeps {
  tcp(botId: string): BotEnvironmentTcp | undefined
  later(ms: number, work: () => void): () => void
}

type Later = EnvironmentHttpDeps["later"]

const encoder = new TextEncoder()

const HEAD_END = encoder.encode("\r\n\r\n")

const CRLF = encoder.encode("\r\n")

const latin1 = new TextDecoder("latin1")

const HIGH_WATER = 256 * 1024

const LOW_WATER = 64 * 1024

const noop = () => {}

class RelayTimeout extends Error {
  constructor() {
    super("the server did not answer in time")
    this.name = "RelayTimeout"
  }
}

class RelayClosed extends Error {
  constructor() {
    super("the server closed the connection")
    this.name = "RelayClosed"
  }
}

class TooLarge extends Error {
  constructor() {
    super("the request body is larger than the relay limit")
    this.name = "TooLarge"
  }
}

function indexOfBytes(haystack: Uint8Array, needle: Uint8Array): number {
  outer: for (let at = 0; at <= haystack.length - needle.length; at += 1) {
    for (let index = 0; index < needle.length; index += 1) {
      if (haystack[at + index] !== needle[index]) continue outer
    }
    return at
  }
  return -1
}

class SocketReader {
  private buffer = new Uint8Array(0)
  private ended = false
  private failure: Error | undefined
  private bytes = 0
  private paused = false
  private readonly waiters = new Set<() => void>()
  private readonly later: Later
  private readonly socket: Duplex
  private readonly signal: AbortSignal | undefined
  private readonly onData = (chunk: Buffer) => {
    const next = new Uint8Array(chunk.length)
    next.set(chunk)
    const merged = new Uint8Array(this.buffer.length + next.length)
    merged.set(this.buffer)
    merged.set(next, this.buffer.length)
    this.buffer = merged
    this.bytes += next.length
    if (!this.paused && this.buffer.length >= HIGH_WATER) {
      this.paused = true
      this.socket.pause()
    }
    this.wake()
  }
  private readonly onEnd = () => {
    this.ended = true
    this.wake()
  }
  private readonly onError = (error: Error) => {
    this.failure = error
    this.wake()
  }
  private readonly onAbort = () => {
    this.failure = new RelayClosed()
    this.socket.destroy()
    this.wake()
  }

  constructor(socket: Duplex, later: Later, signal?: AbortSignal) {
    this.socket = socket
    this.later = later
    this.signal = signal
    socket.on("data", this.onData)
    socket.once("end", this.onEnd)
    socket.once("close", this.onEnd)
    socket.once("error", this.onError)
    if (signal !== undefined) {
      if (signal.aborted) this.onAbort()
      else signal.addEventListener("abort", this.onAbort, { once: true })
    }
  }

  get received(): number {
    return this.bytes
  }

  private wake() {
    for (const waiter of [...this.waiters]) waiter()
  }

  private wait(ms: number): Promise<void> {
    return new Promise((resolve, reject) => {
      let settled = false
      const cancel = this.later(ms, () => {
        if (settled) return
        settled = true
        this.waiters.delete(done)
        reject(new RelayTimeout())
      })
      const done = () => {
        if (settled) return
        settled = true
        cancel()
        this.waiters.delete(done)
        resolve()
      }
      this.waiters.add(done)
    })
  }

  private consume(count: number) {
    this.buffer = this.buffer.slice(count)
    if (this.paused && this.buffer.length <= LOW_WATER) {
      this.paused = false
      this.socket.resume()
    }
  }

  async readUntil(marker: Uint8Array, limit: number, ms: number): Promise<Uint8Array> {
    for (;;) {
      const at = indexOfBytes(this.buffer, marker)
      if (at >= 0) {
        const head = this.buffer.slice(0, at)
        this.consume(at + marker.length)
        return head
      }
      if (this.buffer.length > limit) throw new Error("the server sent too much in its response")
      if (this.failure !== undefined) throw this.failure
      if (this.ended) throw new RelayClosed()
      await this.wait(ms)
    }
  }

  async readExactly(count: number, ms: number): Promise<Uint8Array> {
    while (this.buffer.length < count) {
      if (this.failure !== undefined) throw this.failure
      if (this.ended) throw new RelayClosed()
      await this.wait(ms)
    }
    const bytes = this.buffer.slice(0, count)
    this.consume(count)
    return bytes
  }

  async readSome(ms: number): Promise<Uint8Array | undefined> {
    for (;;) {
      if (this.buffer.length > 0) {
        const bytes = this.buffer
        this.consume(bytes.length)
        return bytes
      }
      if (this.failure !== undefined) throw this.failure
      if (this.ended) return undefined
      await this.wait(ms)
    }
  }

  async readLine(limit: number, ms: number): Promise<string> {
    const line = await this.readUntil(CRLF, limit, ms)
    return latin1.decode(line)
  }

  release(): Uint8Array {
    this.signal?.removeEventListener("abort", this.onAbort)
    this.socket.pause()
    this.socket.off("data", this.onData)
    this.socket.off("end", this.onEnd)
    this.socket.off("close", this.onEnd)
    this.socket.off("error", this.onError)
    for (const waiter of [...this.waiters]) waiter()
    this.waiters.clear()
    const rest = this.buffer
    this.buffer = new Uint8Array(0)
    return rest
  }

  dispose() {
    this.release()
    this.socket.destroy()
  }

  destroy() {
    this.socket.destroy()
  }
}

function writeAll(socket: Duplex, bytes: Uint8Array): Promise<void> {
  if (socket.destroyed) return Promise.reject(new RelayClosed())
  if (socket.write(bytes)) return Promise.resolve()
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      socket.off("drain", drained)
      socket.off("error", failed)
      socket.off("close", closed)
    }
    const drained = () => {
      cleanup()
      resolve()
    }
    const failed = (error: Error) => {
      cleanup()
      reject(error)
    }
    const closed = () => {
      cleanup()
      reject(new RelayClosed())
    }
    socket.once("drain", drained)
    socket.once("error", failed)
    socket.once("close", closed)
  })
}

function targetOf(path: string, query: string): string {
  const target = path === "" ? "/" : `/${path}`
  return query === "" ? target : `${target}?${query}`
}

function requestHead(
  method: string,
  target: string,
  headers: readonly (readonly [string, string])[],
): Uint8Array {
  return encoder.encode(
    [
      `${method} ${target} HTTP/1.1`,
      ...headers.map(([name, value]) => `${name}: ${value}`),
      "",
      "",
    ].join("\r\n"),
  )
}

interface ParsedHead {
  readonly status: number
  readonly headers: readonly (readonly [string, string])[]
}

function parseHead(bytes: Uint8Array): ParsedHead {
  const lines = latin1.decode(bytes).split("\r\n")
  const match = /^HTTP\/1\.[01] ([0-9]{3})/u.exec(lines[0] ?? "")
  if (match === null) throw new Error("the server sent a bad response")
  const headers: [string, string][] = []
  for (const line of lines.slice(1)) {
    if (line === "") continue
    if (line.startsWith(" ") || line.startsWith("\t")) {
      throw new Error("the server folded a response header")
    }
    const at = line.indexOf(":")
    if (at <= 0) continue
    headers.push([line.slice(0, at).trim().toLowerCase(), line.slice(at + 1).trim()])
  }
  return { status: Number(match[1]), headers }
}

type BodyMode =
  | { readonly kind: "none" }
  | { readonly kind: "length"; readonly bytes: number }
  | { readonly kind: "chunked" }
  | { readonly kind: "close" }

function bodyModeOf(
  method: string,
  status: number,
  headers: readonly (readonly [string, string])[],
): BodyMode {
  if (method === "HEAD" || status === 204 || status === 304) return { kind: "none" }
  const transfer = headers.find(([name]) => name === "transfer-encoding")?.[1]?.toLowerCase()
  if (transfer?.includes("chunked") === true) return { kind: "chunked" }
  const length = headers.find(([name]) => name === "content-length")?.[1]
  if (length !== undefined && /^[0-9]+$/u.test(length.trim())) {
    return { kind: "length", bytes: Number(length.trim()) }
  }
  return { kind: "close" }
}

function chunkedBody(reader: SocketReader): () => Promise<Uint8Array | undefined> {
  let remaining = 0
  let complete = false
  return async () => {
    if (complete) return undefined
    if (remaining === 0) {
      const line = await reader.readLine(1024, SPACE_LIMITS.relayIdleMs)
      const size = Number.parseInt(line.split(";")[0]?.trim() ?? "", 16)
      if (!Number.isFinite(size) || size < 0) throw new Error("the server sent a bad chunk")
      if (size === 0) {
        for (;;) {
          const trailer = await reader.readLine(8 * 1024, SPACE_LIMITS.relayIdleMs)
          if (trailer === "") break
        }
        complete = true
        return undefined
      }
      remaining = size
    }
    const data = await reader.readExactly(Math.min(remaining, 64 * 1024), SPACE_LIMITS.relayIdleMs)
    remaining -= data.length
    if (remaining === 0) await reader.readExactly(2, SPACE_LIMITS.relayIdleMs)
    return data
  }
}

function responseBody(reader: SocketReader, mode: BodyMode): ReadableStream<Uint8Array> {
  let remaining = mode.kind === "length" ? mode.bytes : 0
  let finished = false
  const chunks = mode.kind === "chunked" ? chunkedBody(reader) : undefined
  const finish = () => {
    if (finished) return
    finished = true
    reader.dispose()
  }
  return new ReadableStream({
    async pull(controller) {
      try {
        if (mode.kind === "length") {
          if (remaining === 0) {
            finish()
            controller.close()
            return
          }
          const next = await reader.readExactly(
            Math.min(remaining, 64 * 1024),
            SPACE_LIMITS.relayIdleMs,
          )
          remaining -= next.length
          controller.enqueue(next)
          return
        }
        if (chunks !== undefined) {
          const next = await chunks()
          if (next === undefined) {
            finish()
            controller.close()
            return
          }
          if (next.length > 0) controller.enqueue(next)
          return
        }
        const next = await reader.readSome(SPACE_LIMITS.relayIdleMs)
        if (next === undefined) {
          finish()
          controller.close()
          return
        }
        controller.enqueue(next)
      } catch (error) {
        finish()
        controller.error(error)
      }
    },
    cancel() {
      finish()
    },
  })
}

async function sendRequestBody(
  socket: Duplex,
  body: ReadableStream<Uint8Array>,
  chunked: boolean,
  signal: AbortSignal,
): Promise<void> {
  const reader = body.getReader()
  let sent = 0
  try {
    for (;;) {
      if (signal.aborted) throw new RelayClosed()
      const next = await reader.read()
      if (next.done) break
      sent += next.value.length
      if (sent > SPACE_LIMITS.relayRequestBytes) throw new TooLarge()
      if (chunked) {
        await writeAll(socket, encoder.encode(`${next.value.length.toString(16)}\r\n`))
        await writeAll(socket, next.value)
        await writeAll(socket, CRLF)
      } else {
        await writeAll(socket, next.value)
      }
    }
    if (chunked) await writeAll(socket, encoder.encode("0\r\n\r\n"))
  } catch (error) {
    await reader.cancel().catch(() => {})
    throw error
  } finally {
    reader.releaseLock()
  }
}

function timeoutSignal(later: Later, ms: number, signal: AbortSignal) {
  const controller = new AbortController()
  const onAbort = () => controller.abort(signal.reason)
  if (signal.aborted) controller.abort(signal.reason)
  else signal.addEventListener("abort", onAbort, { once: true })
  const cancel = later(ms, () => controller.abort(new RelayTimeout()))
  return {
    signal: controller.signal,
    cancel: () => {
      cancel()
      signal.removeEventListener("abort", onAbort)
    },
  }
}

async function connect(
  deps: EnvironmentHttpDeps,
  botId: string,
  port: number,
  signal: AbortSignal,
): Promise<Duplex> {
  const tcp = deps.tcp(botId)
  if (tcp === undefined) {
    throw new Error("the bot's environment is not available right now")
  }
  const bounded = timeoutSignal(deps.later, SPACE_LIMITS.relayConnectMs, signal)
  try {
    return await tcp.open(port, bounded.signal)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (/ECONNREFUSED/u.test(message)) throw new Error(`nothing is listening on port ${port}`)
    throw new Error(`the bot's VM does not answer on port ${port}: ${message}`)
  } finally {
    bounded.cancel()
  }
}

function unavailable(reason: string): SpaceContentResult {
  return { kind: "unavailable", reason }
}

async function cancelBody(body: ReadableStream<Uint8Array> | null): Promise<void> {
  if (body === null) return
  await body.cancel().catch(() => {})
}

function failureOf(port: number, error: unknown, received: number): string {
  const message = error instanceof Error ? error.message : String(error)
  if (received === 0 && (error instanceof RelayClosed || error instanceof RelayTimeout)) {
    return error instanceof RelayTimeout
      ? `the server on port ${port} did not answer in time`
      : `nothing is listening on port ${port}`
  }
  if (received === 0 && /closed|hang up|ECONNRESET|EPIPE/u.test(message)) {
    return `nothing is listening on port ${port}`
  }
  return `the server on port ${port} failed: ${message}`
}

export function createEnvironmentHttpSource(
  deps: EnvironmentHttpDeps,
): SpaceSource<"environment-http"> {
  const opened = new Set<{ readonly spaceId: string; readonly socket: Duplex }>()
  const serve = async (request: SpaceContentRequest): Promise<SpaceContentResult> => {
    const source = request.space.source
    if (source.kind !== "environment-http") {
      return unavailable("this Space is not served by a VM server")
    }
    const port = source.port
    let socket: Duplex
    try {
      socket = await connect(deps, request.space.botId, port, request.signal)
    } catch (error) {
      await cancelBody(request.body)
      return unavailable(error instanceof Error ? error.message : String(error))
    }
    const tracked = { spaceId: spaceIdOf(request.space.botId, request.space.slug), socket }
    opened.add(tracked)
    socket.once("close", () => opened.delete(tracked))
    const reader = new SocketReader(socket, deps.later, request.signal)
    try {
      const declared = requestContentLength(request.headers)
      if (declared !== undefined && declared > SPACE_LIMITS.relayRequestBytes) {
        reader.dispose()
        await cancelBody(request.body)
        return { kind: "too-large" }
      }
      const chunked = request.body !== null && declared === undefined
      const headers = relayRequestHeaders(request.headers, request.viewer, request.prefix, port)
      if (chunked) headers.push(["transfer-encoding", "chunked"])
      headers.push(["connection", "close"])
      await writeAll(
        socket,
        requestHead(request.method, targetOf(request.path, request.query), headers),
      )
      if (request.body !== null) {
        try {
          await sendRequestBody(socket, request.body, chunked, request.signal)
        } catch (error) {
          if (error instanceof TooLarge) {
            reader.dispose()
            await cancelBody(request.body)
            return { kind: "too-large" }
          }
          throw error
        }
      }
      let parsed = parseHead(
        await reader.readUntil(
          HEAD_END,
          SPACE_LIMITS.relayResponseHeaderBytes,
          SPACE_LIMITS.relayHeadersMs,
        ),
      )
      while (parsed.status >= 100 && parsed.status < 200 && parsed.status !== 101) {
        parsed = parseHead(
          await reader.readUntil(
            HEAD_END,
            SPACE_LIMITS.relayResponseHeaderBytes,
            SPACE_LIMITS.relayHeadersMs,
          ),
        )
      }
      const mode = bodyModeOf(request.method, parsed.status, parsed.headers)
      if (mode.kind === "none") {
        reader.dispose()
        return { kind: "response", status: parsed.status, headers: parsed.headers, body: null }
      }
      return {
        kind: "response",
        status: parsed.status,
        headers: parsed.headers,
        body: responseBody(reader, mode),
      }
    } catch (error) {
      reader.dispose()
      return unavailable(failureOf(port, error, reader.received))
    }
  }

  const upgrade = async (
    request: SpaceUpgradeRequest,
    client: Duplex,
    head: Uint8Array,
  ): Promise<SpaceUpgradeResult> => {
    const source = request.space.source
    if (source.kind !== "environment-http") {
      return { kind: "unavailable", reason: "this Space is not served by a VM server" }
    }
    const port = source.port
    let socket: Duplex
    try {
      socket = await connect(deps, request.space.botId, port, request.signal)
    } catch (error) {
      return {
        kind: "unavailable",
        reason: error instanceof Error ? error.message : String(error),
      }
    }
    const tracked = { spaceId: spaceIdOf(request.space.botId, request.space.slug), socket }
    opened.add(tracked)
    socket.once("close", () => opened.delete(tracked))
    const reader = new SocketReader(socket, deps.later, request.signal)
    try {
      const headers = relayUpgradeRequestHeaders(
        request.headers,
        request.viewer,
        request.prefix,
        port,
      )
      await writeAll(
        socket,
        requestHead("GET", targetOf(encodeURI(request.path), request.query), headers),
      )
      if (head.length > 0) await writeAll(socket, head)
      const bytes = await reader.readUntil(
        HEAD_END,
        SPACE_LIMITS.relayResponseHeaderBytes,
        SPACE_LIMITS.relayHeadersMs,
      )
      const parsed = parseHead(bytes)
      if (parsed.status !== 101) {
        reader.dispose()
        return {
          kind: "rejected",
          message: `the server answered ${parsed.status} instead of upgrading`,
        }
      }
      const rest = reader.release()
      const lines = [
        "HTTP/1.1 101 Switching Protocols",
        ...relayedUpgradeHeaders(parsed.headers).map(([name, value]) => `${name}: ${value}`),
        "",
        "",
      ].join("\r\n")
      await writeAll(client, encoder.encode(lines))
      if (rest.length > 0) await writeAll(client, rest)
      socket.on("error", () => client.destroy())
      client.on("error", () => socket.destroy())
      socket.pipe(client)
      client.pipe(socket)
      socket.once("close", () => client.destroy())
      client.once("close", () => socket.destroy())
      return { kind: "upgraded" }
    } catch (error) {
      reader.dispose()
      return { kind: "unavailable", reason: failureOf(port, error, reader.received) }
    }
  }

  return {
    kind: "environment-http",
    serve,
    upgrade,
    release(spaceId) {
      for (const entry of [...opened]) {
        if (entry.spaceId !== spaceId) continue
        opened.delete(entry)
        entry.socket.destroy()
      }
    },
  }
}

export async function portAnswers(
  tcp: BotEnvironmentTcp,
  port: number,
  later: Later,
  signal?: AbortSignal,
): Promise<boolean> {
  let socket: Duplex
  try {
    socket = signal === undefined ? await tcp.open(port) : await tcp.open(port, signal)
  } catch {
    return false
  }
  return new Promise<boolean>((resolve) => {
    let settled = false
    let cancel = noop
    const cleanup = () => {
      cancel()
      socket.off("data", answered)
      socket.off("end", ended)
      socket.off("close", ended)
      socket.off("error", ended)
    }
    const done = (answer: boolean) => {
      if (settled) return
      settled = true
      cleanup()
      socket.destroy()
      resolve(answer)
    }
    const answered = () => done(true)
    const ended = () => done(false)
    socket.once("data", answered)
    socket.once("end", ended)
    socket.once("close", ended)
    socket.once("error", ended)
    socket.write(encoder.encode("HEAD / HTTP/1.0\r\n\r\n"))
    cancel = later(1_000, () => done(false))
  })
}
