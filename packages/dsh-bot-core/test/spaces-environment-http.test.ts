import { createServer, type Server } from "node:http"
import { connect, createServer as createTcpServer, type Socket } from "node:net"
import { type Duplex, PassThrough } from "node:stream"
import { afterEach, describe, expect, it, vi } from "vitest"
import { createEnvironmentHttpSource, portAnswers } from "../src/host/spaces/environment-http"
import type { BotEnvironmentTcp } from "../src/internal"
import type { SpaceContentRequest, SpaceUpgradeRequest } from "../src/spaces-contract"
import { spaceRecord } from "./support/spaces"

const servers: (Server | ReturnType<typeof createTcpServer>)[] = []
const sockets = new Set<Socket>()

afterEach(async () => {
  for (const socket of sockets) socket.destroy()
  sockets.clear()
  for (const server of servers.splice(0)) {
    if ("closeAllConnections" in server) server.closeAllConnections()
    await new Promise((done) => server.close(done))
  }
})

async function listen(server: Server | ReturnType<typeof createTcpServer>): Promise<number> {
  servers.push(server)
  server.on("connection", (socket: Socket) => {
    sockets.add(socket)
    socket.once("close", () => sockets.delete(socket))
  })
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done))
  const address = server.address()
  if (address === null || typeof address === "string") throw new Error("no address")
  return address.port
}

const later = (ms: number, work: () => void) => {
  const timer = setTimeout(work, ms)
  return () => clearTimeout(timer)
}

const tcp = (): BotEnvironmentTcp => ({
  open: (port, signal) =>
    new Promise((resolve, reject) => {
      const socket = connect({ port, host: "127.0.0.1" })
      const fail = (error: Error) => reject(error)
      socket.once("error", fail)
      signal?.addEventListener("abort", () => fail(new Error("aborted")), { once: true })
      socket.once("connect", () => {
        socket.off("error", fail)
        resolve(socket)
      })
    }),
})

const source = () => createEnvironmentHttpSource({ tcp, later })

const readAll = async (body: ReadableStream<Uint8Array> | null): Promise<string> =>
  body === null ? "" : new Response(body).text()

const contentRequest = (overrides: Partial<SpaceContentRequest> = {}): SpaceContentRequest => ({
  space: spaceRecord({ kind: "environment-http", port: 1 }),
  path: "",
  query: "",
  method: "GET",
  headers: [],
  body: null,
  viewer: "owner",
  prefix: "/bot-spaces/s/TOKEN/",
  signal: new AbortController().signal,
  ...overrides,
})

describe("the environment-http source", () => {
  it("forwards the request without Cookie or Authorization and adds the viewer and prefix", async () => {
    const seen: Record<string, unknown>[] = []
    const server = createServer((request, response) => {
      seen.push(request.headers)
      response.writeHead(200, { "content-type": "application/json" })
      response.end(JSON.stringify({ ok: true }))
    })
    const port = await listen(server)
    const result = await source().serve(
      contentRequest({
        space: spaceRecord({ kind: "environment-http", port }),
        path: "echo",
        query: "a=1",
        headers: [
          ["cookie", "dsh=1"],
          ["authorization", "Bearer x"],
          ["accept", "application/json"],
          ["X-DSH-Space-Viewer", "owner"],
          ["X-Forwarded-Prefix", "/elsewhere/"],
          ["Expect", "100-continue"],
        ],
        viewer: "link",
      }),
    )
    expect(result.kind).toBe("response")
    if (result.kind !== "response") return
    expect(result.status).toBe(200)
    expect(await readAll(result.body)).toBe('{"ok":true}')
    expect(seen[0]).toMatchObject({
      host: `127.0.0.1:${port}`,
      accept: "application/json",
      "x-dsh-space-viewer": "link",
      "x-forwarded-prefix": "/bot-spaces/s/TOKEN/",
    })
    expect(seen[0]).not.toHaveProperty("cookie")
    expect(seen[0]).not.toHaveProperty("authorization")
    expect(seen[0]).not.toHaveProperty("expect")
    expect(seen[0]["x-dsh-space-viewer"]).toBe("link")
    expect(seen[0]["x-forwarded-prefix"]).toBe("/bot-spaces/s/TOKEN/")
  })

  it("keeps the query and the method", async () => {
    const seen: { method?: string; url?: string }[] = []
    const server = createServer((request, response) => {
      seen.push({ method: request.method, url: request.url })
      request.resume()
      request.once("end", () => {
        response.writeHead(201)
        response.end("made")
      })
    })
    const port = await listen(server)
    const bytes = new TextEncoder().encode("payload")
    const result = await source().serve(
      contentRequest({
        space: spaceRecord({ kind: "environment-http", port }),
        path: "items/",
        query: "q=1&r=2",
        method: "POST",
        headers: [["content-length", String(bytes.length)]],
        body: new ReadableStream({
          start(controller) {
            controller.enqueue(bytes)
            controller.close()
          },
        }),
      }),
    )
    expect(seen[0]).toEqual({ method: "POST", url: "/items/?q=1&r=2" })
    expect(result.kind === "response" ? result.status : undefined).toBe(201)
  })

  it("decodes a chunked response and a content-length response", async () => {
    const chunked = createServer((_request, response) => {
      response.writeHead(200, { "content-type": "text/plain" })
      response.write("one")
      response.write("two")
      response.end()
    })
    const chunkedPort = await listen(chunked)
    const first = await source().serve(
      contentRequest({ space: spaceRecord({ kind: "environment-http", port: chunkedPort }) }),
    )
    expect(first.kind).toBe("response")
    if (first.kind === "response") expect(await readAll(first.body)).toBe("onetwo")

    const sized = createServer((_request, response) => {
      const body = "sized"
      response.writeHead(200, {
        "content-type": "text/plain",
        "content-length": String(body.length),
      })
      response.end(body)
    })
    const sizedPort = await listen(sized)
    const second = await source().serve(
      contentRequest({ space: spaceRecord({ kind: "environment-http", port: sizedPort }) }),
    )
    expect(second.kind).toBe("response")
    if (second.kind === "response") expect(await readAll(second.body)).toBe("sized")
  })

  it("reads a response that ends with the connection", async () => {
    const server = createTcpServer((socket) => {
      socket.write("HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\n\r\nuntil close")
      socket.end()
    })
    const port = await listen(server)
    const result = await source().serve(
      contentRequest({ space: spaceRecord({ kind: "environment-http", port }) }),
    )
    expect(result.kind).toBe("response")
    if (result.kind === "response") expect(await readAll(result.body)).toBe("until close")
  })

  it("answers too-large when the declared body is over the limit, and cancels it", async () => {
    let reached = false
    const server = createServer((_request, response) => {
      reached = true
      response.end()
    })
    const port = await listen(server)
    const cancel = vi.fn()
    const result = await source().serve(
      contentRequest({
        space: spaceRecord({ kind: "environment-http", port }),
        method: "POST",
        headers: [["content-length", String(65 * 1024 * 1024)]],
        body: new ReadableStream({ start() {}, cancel }),
      }),
    )
    expect(result).toEqual({ kind: "too-large" })
    expect(reached).toBe(false)
    expect(cancel).toHaveBeenCalled()
  })

  it("answers too-large when a streamed body passes the limit", async () => {
    const server = createServer((request, response) => {
      request.resume()
      request.once("end", () => response.end("done"))
    })
    const port = await listen(server)
    const chunk = new Uint8Array(1024 * 1024)
    let sent = 0
    const cancel = vi.fn()
    const result = await source().serve(
      contentRequest({
        space: spaceRecord({ kind: "environment-http", port }),
        method: "POST",
        body: new ReadableStream({
          pull(controller) {
            sent += 1
            controller.enqueue(chunk)
          },
          cancel,
        }),
      }),
    )
    expect(result).toEqual({ kind: "too-large" })
    expect(cancel).toHaveBeenCalled()
  })

  it("skips an interim 1xx response and returns the final one", async () => {
    const server = createTcpServer((socket) => {
      socket.write("HTTP/1.1 100 Continue\r\n\r\nHTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok")
      socket.end()
    })
    const port = await listen(server)
    const result = await source().serve(
      contentRequest({ space: spaceRecord({ kind: "environment-http", port }) }),
    )
    expect(result.kind).toBe("response")
    if (result.kind !== "response") return
    expect(result.status).toBe(200)
    expect(await readAll(result.body)).toBe("ok")
  })

  it("says nothing is listening when the port refuses a connection", async () => {
    const probe = createTcpServer()
    const port = await listen(probe)
    await new Promise((done) => probe.close(done))
    servers.splice(servers.indexOf(probe), 1)
    const result = await source().serve(
      contentRequest({ space: spaceRecord({ kind: "environment-http", port }) }),
    )
    expect(result.kind).toBe("unavailable")
    expect(result.kind === "unavailable" ? result.reason : "").toContain(
      `nothing is listening on port ${port}`,
    )
  })

  it("reports an unreachable server and a refused upgrade as typed outcomes", async () => {
    const probe = createTcpServer()
    const closedPort = await listen(probe)
    await new Promise((done) => probe.close(done))
    servers.splice(servers.indexOf(probe), 1)
    const request: SpaceUpgradeRequest = {
      space: spaceRecord({ kind: "environment-http", port: closedPort }),
      path: "ws",
      query: "",
      headers: [
        ["connection", "Upgrade"],
        ["upgrade", "websocket"],
        ["sec-websocket-key", "abc"],
        ["sec-websocket-version", "13"],
      ],
      viewer: "owner",
      prefix: "/bot-spaces/s/TOKEN/",
      signal: new AbortController().signal,
    }
    const missing = await source().upgrade?.(request, new PassThrough() as Duplex, new Uint8Array())
    expect(missing?.kind).toBe("unavailable")
    expect(missing?.kind === "unavailable" ? missing.reason : "").toContain(
      `nothing is listening on port ${closedPort}`,
    )
    const server = createServer()
    server.on("upgrade", (_request, socket: Socket) => {
      socket.write("HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n")
      socket.end()
    })
    const port = await listen(server)
    const refused = await source().upgrade?.(
      { ...request, space: spaceRecord({ kind: "environment-http", port }) },
      new PassThrough() as Duplex,
      new Uint8Array(),
    )
    expect(refused).toEqual({
      kind: "rejected",
      message: "the server answered 404 instead of upgrading",
    })
  })

  it("destroys the client when the upstream WebSocket fails after the handshake", async () => {
    const server = createTcpServer((socket) => {
      socket.on("error", () => {})
      socket.write(
        "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n",
      )
      setTimeout(() => socket.destroy(new Error("the VM server restarted")), 10)
    })
    const port = await listen(server)
    const client = new PassThrough()
    const request: SpaceUpgradeRequest = {
      space: spaceRecord({ kind: "environment-http", port }),
      path: "ws",
      query: "",
      headers: [],
      viewer: "owner",
      prefix: "/bot-spaces/s/TOKEN/",
      signal: new AbortController().signal,
    }
    const result = await source().upgrade?.(request, client as Duplex, new Uint8Array())
    expect(result?.kind).toBe("upgraded")
    await new Promise((done) => setTimeout(done, 60))
    expect(client.destroyed).toBe(true)
  })

  it("upgrades a WebSocket and pipes both ways", async () => {
    const server = createServer()
    server.on("upgrade", (request, socket: Socket) => {
      if (request.headers["x-dsh-space-viewer"] !== "public") {
        socket.destroy()
        return
      }
      socket.write(
        "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ok\r\n\r\n",
      )
      socket.on("data", (chunk) => socket.write(chunk))
    })
    const port = await listen(server)
    const client = new PassThrough()
    const request: SpaceUpgradeRequest = {
      space: spaceRecord({ kind: "environment-http", port }),
      path: "ws",
      query: "room=1",
      headers: [
        ["upgrade", "websocket"],
        ["connection", "Upgrade"],
        ["sec-websocket-key", "abc"],
        ["sec-websocket-version", "13"],
        ["cookie", "dsh=1"],
      ],
      viewer: "public",
      prefix: "/bot-spaces/s/TOKEN/",
      signal: new AbortController().signal,
    }
    const chunks: string[] = []
    client.on("data", (chunk: Buffer) => chunks.push(chunk.toString()))
    const outcome = await source().upgrade?.(request, client as Duplex, new Uint8Array())
    expect(outcome?.kind).toBe("upgraded")
    await new Promise((done) => setImmediate(done))
    expect(chunks.join("")).toContain("HTTP/1.1 101 Switching Protocols")
    expect(chunks.join("")).toContain("sec-websocket-accept: ok")
    client.write("ping")
    await new Promise((done) => setTimeout(done, 50))
    expect(chunks.join("")).toContain("ping")
    client.destroy()
  })

  it("closes open relays when the Space is released", async () => {
    const server = createTcpServer((socket) => {
      socket.write("HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\n\r\n")
    })
    const port = await listen(server)
    const relay = source()
    const result = await relay.serve(
      contentRequest({ space: spaceRecord({ kind: "environment-http", port }) }),
    )
    expect(result.kind).toBe("response")
    if (result.kind !== "response" || result.body === null) return
    const reader = result.body.getReader()
    relay.release?.("b1:demo")
    const next = await reader.read().then(
      () => true,
      () => true,
    )
    expect(next).toBe(true)
    expect(relay.release?.("other:space")).toBeUndefined()
  })

  it("answers whether a port is an HTTP server, and not a silent one", async () => {
    const server = createServer((_request, response) => {
      response.writeHead(200)
      response.end()
    })
    const port = await listen(server)
    expect(await portAnswers(tcp(), port, later)).toBe(true)
    const silent = createTcpServer((socket) => {
      socket.on("data", () => {})
    })
    const silentPort = await listen(silent)
    expect(await portAnswers(tcp(), silentPort, later)).toBe(false)
    const closed = createTcpServer()
    const closedPort = await listen(closed)
    await new Promise((done) => closed.close(done))
    servers.splice(servers.indexOf(closed), 1)
    expect(await portAnswers(tcp(), closedPort, later)).toBe(false)
  })
})
