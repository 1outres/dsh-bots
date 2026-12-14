import { EventEmitter } from "node:events"
import { mkdtemp, rm } from "node:fs/promises"
import { createServer } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { SSH_CONNECTION_DEFAULTS, SshConnection } from "../../src/vm/node/ssh/connection"

const waits = (ms: number) => new Promise((done) => setTimeout(done, ms))

describe("the TCP forward of an SSH connection", () => {
  let directory: string
  const servers: ReturnType<typeof createServer>[] = []

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), "dsh-tcp-"))
  })

  afterEach(async () => {
    for (const server of servers.splice(0)) {
      await new Promise((done) => server.close(done))
    }
    await rm(directory, { recursive: true, force: true })
  })

  function connected(control: (args: string[]) => Promise<void>) {
    const connection = Object.create(SshConnection.prototype) as SshConnection
    Object.assign(connection, {
      ready: Promise.resolve({ root: "/root" }),
      directory,
      closed: false,
      failure: undefined,
      lifetime: new AbortController(),
      sockets: new Set(),
      tcpForwards: new Map(),
      nextSocket: 0,
      config: { ...SSH_CONNECTION_DEFAULTS, tcpForwardIdleMs: 20 },
      controlCommand: control,
    })
    return connection
  }

  async function listening(path: string): Promise<void> {
    const server = createServer((socket) => socket.on("data", () => {}))
    servers.push(server)
    await new Promise<void>((done) => server.listen(path, done))
  }

  it("opens one forward per port and cancels it after the last socket closes", async () => {
    const local = join(directory, "t3000-0")
    await listening(local)
    const commands: string[][] = []
    const connection = connected(async (args) => {
      commands.push(args)
    })
    const first = await connection.connectTcp(3000)
    const second = await connection.connectTcp(3000)
    const opens = commands.filter((args) => args.includes("forward"))
    expect(opens).toHaveLength(1)
    expect(opens[0]).toContain(`-L`)
    expect(opens[0]).toContain(`${local}:127.0.0.1:3000`)
    first.destroy()
    second.destroy()
    await waits(60)
    const cancels = commands.filter((args) => args.includes("cancel"))
    expect(cancels).toHaveLength(1)
    expect(cancels[0]).toContain(`${local}:127.0.0.1:3000`)
  })

  it("gives every forward its own socket path, so an idle cancel cannot remove a new one", async () => {
    const firstLocal = join(directory, "t3002-0")
    const secondLocal = join(directory, "t3002-1")
    await listening(firstLocal)
    await listening(secondLocal)
    const commands: string[][] = []
    const connection = connected(async (args) => {
      commands.push(args)
    })
    const first = await connection.connectTcp(3002)
    first.destroy()
    await waits(60)
    const second = await connection.connectTcp(3002)
    const opens = commands.filter((args) => args.includes("forward"))
    expect(opens).toHaveLength(2)
    expect(opens[0]).toContain(`${firstLocal}:127.0.0.1:3002`)
    expect(opens[1]).toContain(`${secondLocal}:127.0.0.1:3002`)
    second.destroy()
  })

  it("removes the socket file and the forward when opening it fails", async () => {
    const local = join(directory, "t3003-0")
    let fail = true
    const commands: string[][] = []
    const connection = connected(async (args) => {
      commands.push(args)
      if (fail && args.includes("forward")) throw new Error("forward refused")
    })
    await expect(connection.connectTcp(3003)).rejects.toThrow("forward refused")
    expect(commands.filter((args) => args.includes("cancel"))).toHaveLength(1)
    const retry = join(directory, "t3003-1")
    await listening(retry)
    fail = false
    const socket = await connection.connectTcp(3003)
    expect(commands.filter((args) => args.includes("forward")).at(-1)).toEqual([
      "-O",
      "forward",
      "-o",
      "ExitOnForwardFailure=yes",
      "-L",
      `${retry}:127.0.0.1:3003`,
    ])
    socket.destroy()
  })

  it("opens a new connection after the control master died", async () => {
    const { Reconnector } = await import("../../src/vm/host/reconnect")
    const opened: { dead: boolean; tcp: string[] }[] = []
    const front = new Reconnector({
      host: "h",
      open: async () => {
        const state = { dead: false, tcp: [] as string[] }
        opened.push(state)
        const connection = {
          ready: Promise.resolve({ root: "/root" }),
          ptcLaunch: undefined,
          request: (async () => null) as never,
          connectStream: async () => new EventEmitter(),
          connectTcp: async (port: number) => {
            state.tcp.push(String(port))
            return new EventEmitter()
          },
        }
        return { connection: { ...connection, state }, close: async () => {} }
      },
      failed: (connection) => (connection as unknown as { state: { dead: boolean } }).state.dead,
      retryDelayMs: 0,
      idleMs: 0,
      now: () => 0,
      later: () => () => {},
      unreachable: () => {},
    })
    const first = await front.connectTcp(3000)
    first.emit("close")
    if (opened[0] !== undefined) opened[0].dead = true
    const second = await front.connectTcp(3000)
    second.emit("close")
    expect(opened).toHaveLength(2)
    expect(opened[0]?.tcp).toEqual(["3000"])
    expect(opened[1]?.tcp).toEqual(["3000"])
  })
})
