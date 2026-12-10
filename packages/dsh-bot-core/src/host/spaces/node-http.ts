import type { IncomingMessage, ServerResponse } from "node:http"
import type { Duplex } from "node:stream"
import type { SpacePageErrorCode } from "../../shared/spaces"
import type { SpaceHttpRequest, SpaceHttpResponse, SpaceUpgradeResult } from "./http"
import type { LiveSink } from "./live"

const hasBody = (request: IncomingMessage): boolean => {
  const length = request.headers["content-length"]
  return (
    request.headers["transfer-encoding"] !== undefined || (length !== undefined && length !== "0")
  )
}

function bodyStream(request: IncomingMessage): ReadableStream<Uint8Array> | null {
  if (!hasBody(request)) return null
  let pending: Uint8Array[] = []
  let ended = false
  let closed = false
  const flush = (controller: ReadableStreamDefaultController<Uint8Array>) => {
    if (closed) return
    while (pending.length > 0 && (controller.desiredSize ?? 0) > 0) {
      controller.enqueue(pending.shift() as Uint8Array)
    }
    if (ended && pending.length === 0) {
      closed = true
      controller.close()
      return
    }
    if (pending.length === 0) request.resume()
    else request.pause()
  }
  return new ReadableStream(
    {
      start(controller) {
        request.on("data", (chunk: Buffer) => {
          if (closed) return
          pending.push(new Uint8Array(chunk))
          flush(controller)
        })
        request.once("end", () => {
          ended = true
          flush(controller)
        })
        request.once("error", (error) => {
          if (closed) return
          closed = true
          controller.error(error)
        })
        request.pause()
      },
      pull(controller) {
        flush(controller)
      },
      cancel() {
        closed = true
        pending = []
        request.resume()
      },
    },
    { highWaterMark: 1 },
  )
}

function headersOf(request: IncomingMessage): readonly (readonly [string, string])[] {
  const pairs: [string, string][] = []
  for (const [name, value] of Object.entries(request.headers)) {
    if (value === undefined) continue
    for (const item of Array.isArray(value) ? value : [value]) pairs.push([name, item])
  }
  return pairs
}

export function spaceRequestOf(request: IncomingMessage, signal: AbortSignal): SpaceHttpRequest {
  const url = new URL(request.url ?? "/", "http://space.invalid")
  const headers = headersOf(request)
  return {
    method: request.method ?? "GET",
    path: url.pathname,
    query: url.searchParams,
    header(name) {
      const value = request.headers[name.toLowerCase()]
      return Array.isArray(value) ? value[0] : value
    },
    headers: () => headers,
    body: bodyStream(request),
    signal,
  }
}

export function spaceUpgradeAttemptOf(
  request: IncomingMessage,
  signal: AbortSignal,
): {
  readonly token: string
  readonly path: string
  readonly query: URLSearchParams
  readonly headers: readonly (readonly [string, string])[]
  readonly signal: AbortSignal
} {
  const url = new URL(request.url ?? "/", "http://space.invalid")
  return {
    token: url.searchParams.get("token") ?? "",
    path: url.searchParams.get("path") ?? "",
    query: url.searchParams,
    headers: headersOf(request),
    signal,
  }
}

function sseSink(response: ServerResponse): LiveSink {
  return {
    send(event, data) {
      if (!response.writableEnded)
        response.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
    },
    comment() {
      if (!response.writableEnded) response.write(": keep-alive\n\n")
    },
    close() {
      if (!response.writableEnded) response.end()
    },
  }
}

export async function writeSpaceResponse(
  request: IncomingMessage,
  response: ServerResponse,
  result: SpaceHttpResponse,
): Promise<void> {
  if (result.kind === "stream") {
    response.writeHead(200, { ...result.headers })
    response.flushHeaders()
    response.write(": open\n\n")
    const detach = result.attach(sseSink(response))
    if (detach === undefined) {
      response.end()
      return
    }
    const done = () => detach()
    request.on("close", done)
    response.on("close", done)
    return
  }
  response.writeHead(result.status, { ...result.headers })
  if (result.body === null) {
    response.end()
    return
  }
  if (result.body instanceof Uint8Array) {
    response.end(result.body)
    return
  }
  const reader = result.body.getReader()
  const stop = () => void reader.cancel().catch(() => {})
  response.on("close", stop)
  try {
    for (;;) {
      const next = await reader.read()
      if (next.done) break
      if (!response.write(next.value)) {
        await new Promise<void>((resolve) => response.once("drain", () => resolve()))
      }
    }
    response.end()
  } catch {
    response.destroy()
  } finally {
    response.off("close", stop)
  }
}

const STATUS_TEXT: Readonly<Record<number, string>> = {
  400: "Bad Request",
  404: "Not Found",
  429: "Too Many Requests",
  501: "Not Implemented",
  502: "Bad Gateway",
  503: "Service Unavailable",
}

const errorCodeOf = (status: number): SpacePageErrorCode => {
  if (status === 404) return "space/not-found"
  if (status === 400) return "space/bad-request"
  if (status === 429) return "space/rate-limited"
  return "space/unavailable"
}

export function writeUpgradeRefusal(socket: Duplex, status: number, message: string): void {
  if (socket.destroyed) return
  const body = JSON.stringify({ error: errorCodeOf(status), message })
  const head = [
    `HTTP/1.1 ${status} ${STATUS_TEXT[status] ?? "Error"}`,
    "Content-Type: application/json; charset=utf-8",
    `Content-Length: ${Buffer.byteLength(body)}`,
    "Cache-Control: no-store",
    "Connection: close",
    "",
    "",
  ].join("\r\n")
  socket.end(`${head}${body}`)
}

export function writeUpgradeResult(socket: Duplex, result: SpaceUpgradeResult): void {
  if (result.kind === "upgraded") return
  writeUpgradeRefusal(socket, result.status, result.message)
}
