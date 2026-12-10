import { createServer, type Server } from "node:http"
import { connect, type Socket } from "node:net"
import type { Duplex } from "node:stream"
import { afterEach, describe, expect, it, vi } from "vitest"
import { createSpaceHttp, type SpaceHttpDeps } from "../src/host/spaces/http"
import { spaceUpgradeAttemptOf, writeUpgradeResult } from "../src/host/spaces/node-http"
import { createSpaceRelays } from "../src/host/spaces/relays"
import { createSpaceUpgrades } from "../src/host/spaces/upgrades"
import { SPACE_LIMITS, type SpaceRecord, spaceIdOf } from "../src/shared/spaces"
import type { SpaceSource } from "../src/spaces-contract"
import { spaceRecord } from "./support/spaces"

const TOKEN = "A".repeat(43)
const ID = spaceIdOf("b1", "demo")

const record = (overrides: Partial<SpaceRecord> = {}) =>
  spaceRecord({ kind: "environment-http", port: 3000 }, overrides)

const servers: Server[] = []
const sockets = new Set<Socket>()

afterEach(async () => {
  for (const socket of sockets) socket.destroy()
  sockets.clear()
  for (const server of servers.splice(0)) {
    server.closeAllConnections()
    await new Promise((done) => server.close(done))
  }
})

async function scene(options: {
  readonly space?: SpaceRecord
  readonly upgrade?: SpaceSource["upgrade"]
  readonly resolve?: (token: string) => boolean
}) {
  const space = options.space ?? record()
  const upgrades = createSpaceUpgrades()
  const http = createSpaceHttp({
    access: {
      resolve: (token) =>
        token === TOKEN && (options.resolve?.(token) ?? true)
          ? {
              spaceId: ID,
              space,
              kind: "frame",
              viewer: "owner",
              hash: "hash",
              expiresAt: null,
            }
          : undefined,
    },
    sources: {
      serve: async () => ({ kind: "not-found" }),
      upgrade: options.upgrade ?? (async () => ({ kind: "not-supported" as const })),
    },
    kv: {} as SpaceHttpDeps["kv"],
    events: {} as SpaceHttpDeps["events"],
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
  const server = createServer((_request, response) => {
    response.writeHead(404)
    response.end()
  })
  server.on("upgrade", (request, socket: Duplex, head) => {
    const tracked = socket as Socket
    sockets.add(tracked)
    socket.once("close", () => sockets.delete(tracked))
    const aborted = new AbortController()
    socket.once("close", () => aborted.abort())
    void http
      .upgrade(spaceUpgradeAttemptOf(request, aborted.signal), socket, head)
      .then((result) => writeUpgradeResult(socket, result))
  })
  servers.push(server)
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done))
  const address = server.address()
  if (address === null || typeof address === "string") throw new Error("no address")
  return { http, upgrades, port: address.port }
}

function socketTo(port: number): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = connect({ port, host: "127.0.0.1" })
    sockets.add(socket)
    socket.once("error", reject)
    socket.once("connect", () => resolve(socket))
    socket.once("close", () => sockets.delete(socket))
  })
}

function readUntil(socket: Socket, marker: string, timeout = 2_000): Promise<string> {
  return new Promise((resolve, reject) => {
    let text = ""
    const timer = setTimeout(() => {
      cleanup()
      reject(new Error(`timed out waiting for ${marker}: ${JSON.stringify(text)}`))
    }, timeout)
    const cleanup = () => {
      clearTimeout(timer)
      socket.off("data", onData)
      socket.off("error", onError)
      socket.off("close", onClose)
    }
    const onData = (chunk: Buffer) => {
      text += chunk.toString()
      if (!text.includes(marker)) return
      cleanup()
      resolve(text)
    }
    const onError = (error: Error) => {
      cleanup()
      reject(error)
    }
    const onClose = () => {
      cleanup()
      reject(new Error(`the socket closed before ${marker}: ${JSON.stringify(text)}`))
    }
    socket.on("data", onData)
    socket.once("error", onError)
    socket.once("close", onClose)
  })
}

const handshake = (token: string, path: string) =>
  [
    `GET /bot-spaces/ws?token=${encodeURIComponent(token)}&path=${encodeURIComponent(path)} HTTP/1.1`,
    "Host: dsh.example",
    "Connection: Upgrade",
    "Upgrade: websocket",
    "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==",
    "Sec-WebSocket-Version: 13",
    "Cookie: dsh=1",
    "",
    "",
  ].join("\r\n")

describe("the Space WebSocket route", () => {
  it("answers a bad token with the same 404 body as the HTTP route", async () => {
    const { port } = await scene({})
    const socket = await socketTo(port)
    socket.write(handshake("B".repeat(43), "ws"))
    const answer = await readUntil(socket, "space/not-found")
    expect(answer).toContain("HTTP/1.1 404 Not Found")
    expect(answer).toContain("space/not-found")
  })

  it("refuses a path that leaves the Space", async () => {
    const { port } = await scene({})
    const socket = await socketTo(port)
    socket.write(handshake(TOKEN, "../other"))
    const answer = await readUntil(socket, "\r\n\r\n")
    expect(answer).toContain("HTTP/1.1 400 Bad Request")
  })

  it("answers 501 when the source has no WebSocket server", async () => {
    const { port } = await scene({ space: spaceRecord({ kind: "snapshot", revision: 1 }) })
    const socket = await socketTo(port)
    socket.write(handshake(TOKEN, "ws"))
    const answer = await readUntil(socket, "\r\n\r\n")
    expect(answer).toContain("HTTP/1.1 501 Not Implemented")
  })

  it("passes the socket to the source and carries bytes both ways", async () => {
    const seen: { path: string; viewer: string }[] = []
    const upgrade = vi.fn(async (request, client: Duplex) => {
      seen.push({ path: request.path, viewer: request.viewer })
      client.write(
        "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ok\r\n\r\n",
      )
      client.on("data", (chunk) => client.write(chunk))
      return { kind: "upgraded" as const }
    })
    const { port, upgrades } = await scene({ upgrade })
    const socket = await socketTo(port)
    socket.write(handshake(TOKEN, "chat"))
    const head = await readUntil(socket, "\r\n\r\n")
    expect(head).toContain("HTTP/1.1 101 Switching Protocols")
    expect(seen).toEqual([{ path: "chat", viewer: "owner" }])
    expect(upgrades.count(ID)).toBe(1)
    socket.write("hello")
    expect(await readUntil(socket, "hello")).toContain("hello")
    expect(upgrade).toHaveBeenCalledOnce()
  })

  it("closes a WebSocket whose link was revoked", async () => {
    let allowed = true
    const upgrade = async (_request: unknown, client: Duplex) => {
      client.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\n\r\n")
      return { kind: "upgraded" as const }
    }
    const { port, upgrades } = await scene({ upgrade, resolve: () => allowed })
    const socket = await socketTo(port)
    const closed = new Promise<boolean>((resolve) => socket.once("close", () => resolve(true)))
    socket.write(handshake(TOKEN, "ws"))
    await readUntil(socket, "\r\n\r\n")
    allowed = false
    upgrades.close((connection) => !allowed && connection.spaceId === ID)
    expect(await closed).toBe(true)
  })

  it("refuses more WebSockets of a Space than allowed", async () => {
    const { port, upgrades } = await scene({
      upgrade: async () => ({ kind: "upgraded" as const }),
    })
    for (let index = 0; index < SPACE_LIMITS.relayWebSocketsPerSpace; index += 1) {
      upgrades.open({
        spaceId: ID,
        access: `h${index}`,
        viewer: "owner",
        expiresAt: null,
        close: () => {},
      })
    }
    const socket = await socketTo(port)
    socket.write(handshake(TOKEN, "ws"))
    const answer = await readUntil(socket, "\r\n\r\n")
    expect(answer).toContain("HTTP/1.1 503 Service Unavailable")
  })
})
