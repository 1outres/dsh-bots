import { describe, expect, it } from "vitest"
import type {
  BridgeConnection,
  BridgeEvent,
  BridgeServerConfig,
} from "../../src/connector-proton/host/bridge/api"
import { BridgeSetupError } from "../../src/connector-proton/host/bridge/configure"
import type {
  LaunchedProcess,
  LaunchSpec,
  ProcessExit,
} from "../../src/connector-proton/host/bridge/process"
import {
  type BridgeSupervisorDeps,
  type BridgeTiming,
  createBridgeSupervisor,
  type PreparedBridge,
} from "../../src/connector-proton/host/bridge/supervisor"
import { manualClock, settle } from "./support/clock"

const TIMING: BridgeTiming = {
  startMs: 1000,
  adoptMs: 100,
  restartDelaysMs: [10, 20],
  maxRestarts: 2,
  healthyMs: 5000,
}

const PREPARED: PreparedBridge = {
  launch: { program: "/data/bridge", args: ["--grpc"], env: { PATH: "/bin" }, cwd: "/data/home" },
  serverConfig: "/data/config/grpcServerConfig.json",
  socketDirectory: "/tmp",
  lock: "/data/cache/protonmail/bridge-v3/bridge-v3.lock",
}

const configText = (token: string) =>
  JSON.stringify({
    port: 0,
    cert: "-----BEGIN CERTIFICATE-----x",
    token,
    fileSocketPath: `/tmp/${token}`,
  })

function fakeConnection(config: BridgeServerConfig, log: string[]) {
  let end: (reason: string) => void = () => {}
  const ended = new Promise<string>((resolve) => {
    end = resolve
  })
  const connection = {
    ended,
    close: async () => void log.push(`close ${config.token}`),
    quit: async () => void log.push(`quit ${config.token}`),
    mailServerSettings: async () => ({
      imapPort: 1143,
      smtpPort: 1025,
      imapTls: "starttls",
      smtpTls: "starttls",
    }),
  } as unknown as BridgeConnection
  return { connection, end: (reason: string) => end(reason) }
}

function setup(overrides: Partial<BridgeSupervisorDeps> = {}) {
  const clock = manualClock()
  const log: string[] = []
  const files = new Map<string, string>()
  let watcher: (() => void) | undefined
  const children: { spec: LaunchSpec; exit(exit: ProcessExit): void; stopped: boolean }[] = []
  const connections = new Map<string, ReturnType<typeof fakeConnection>>()
  const events: BridgeEvent[] = []
  let emit: (event: BridgeEvent) => void = () => {}
  const lock: { held?: { pid: number; ours: boolean } } = {}
  const deps: BridgeSupervisorDeps = {
    async holder() {
      return lock.held
    },
    async terminate(pid) {
      log.push(`terminate ${pid}`)
      lock.held = undefined
    },
    async beforeLaunch() {
      log.push("verify")
    },
    async afterStop() {
      log.push("agent stopped")
    },
    async prepare(progress) {
      progress("Installing")
      log.push("prepare")
      return PREPARED
    },
    launch(spec): LaunchedProcess {
      log.push("launch")
      let exit: (value: ProcessExit) => void = () => {}
      const exited = new Promise<ProcessExit>((resolve) => {
        exit = resolve
      })
      const child = { spec, exit: (value: ProcessExit) => exit(value), stopped: false }
      children.push(child)
      return {
        exited,
        stop() {
          child.stopped = true
          log.push("stop")
          exit({ code: null, signal: "SIGTERM" })
        },
      }
    },
    config: {
      read: async (path) => files.get(path),
      remove: async (path) => void files.delete(path),
      watch(_path, listener) {
        watcher = listener
        return () => {
          watcher = undefined
        }
      },
    },
    async connect(config, onEvent) {
      log.push(`connect ${config.token}`)
      if (config.token.startsWith("stale")) throw new Error("ENOENT")
      emit = onEvent
      const fake = fakeConnection(config, log)
      connections.set(config.token, fake)
      return fake.connection
    },
    connecting() {
      log.push("connecting")
    },
    async configure() {
      log.push("configure")
    },
    async connected() {
      log.push("connected")
    },
    event: (event) => void events.push(event),
    later: clock.later,
    timing: TIMING,
    warn: (message) => void log.push(`warn ${message}`),
    ...overrides,
  }
  const supervisor = createBridgeSupervisor(deps)
  const writeConfig = async (token: string) => {
    files.set(PREPARED.serverConfig, configText(token))
    watcher?.()
    await settle()
  }
  return {
    lock,
    clock,
    log,
    children,
    connections,
    events,
    supervisor,
    writeConfig,
    emit: (event: BridgeEvent) => emit(event),
    readiness: () => supervisor.readiness.read(),
  }
}

describe("the Bridge supervisor", () => {
  it("prepares, starts, connects, sets up and then is ready", async () => {
    const s = setup()
    const seen: unknown[] = []
    s.supervisor.readiness.subscribe(() => seen.push(s.readiness()))
    s.supervisor.start()
    await settle()
    expect(s.readiness()).toEqual({ state: "preparing", step: "Starting Proton Mail Bridge" })
    expect(s.children[0]?.spec).toEqual(PREPARED.launch)
    await s.writeConfig("one")
    expect(s.readiness()).toEqual({ state: "ready" })
    expect(s.log).toEqual([
      "prepare",
      "verify",
      "launch",
      "connecting",
      "connect one",
      "configure",
      "connected",
    ])
    expect(s.supervisor.connection()).toBe(s.connections.get("one")?.connection)
    expect(seen).toContainEqual({ state: "preparing", step: "Installing" })
    expect(seen).toContainEqual({ state: "preparing", step: "Connecting to Proton Mail Bridge" })
    expect(seen).toContainEqual({ state: "preparing", step: "Setting up Proton Mail Bridge" })
  })

  it("fails with the reason when preparing fails, and starts nothing", async () => {
    const s = setup({
      prepare: async () => {
        throw new Error("pass is not installed on the Host")
      },
    })
    s.supervisor.start()
    await settle()
    expect(s.readiness()).toEqual({
      state: "failed",
      code: "bridge-prepare",
      reason: "pass is not installed on the Host",
    })
    expect(s.children).toEqual([])
  })

  it("waits for a fresh config when the one it finds cannot be reached", async () => {
    const s = setup()
    s.supervisor.start()
    await settle()
    await s.writeConfig("stale-1")
    expect(s.readiness().state).toBe("preparing")
    await s.writeConfig("two")
    expect(s.readiness()).toEqual({ state: "ready" })
  })

  it("follows Bridge when it restarts itself with a new socket and token", async () => {
    const s = setup()
    s.supervisor.start()
    await settle()
    await s.writeConfig("one")
    s.connections.get("one")?.end("the event stream of Proton Mail Bridge ended")
    s.children[0]?.exit({ code: 0, signal: null })
    await settle()
    expect(s.readiness()).toEqual({
      state: "preparing",
      step: "Reconnecting to Proton Mail Bridge",
    })
    await s.writeConfig("two")
    expect(s.readiness()).toEqual({ state: "ready" })
    expect(s.supervisor.connection()).toBe(s.connections.get("two")?.connection)
    await s.clock.advance(1000)
    expect(s.log.filter((line) => line === "launch")).toHaveLength(1)
  })

  it("starts Bridge again with a delay when it stops and does not come back", async () => {
    const s = setup()
    s.supervisor.start()
    await settle()
    await s.writeConfig("one")
    s.connections.get("one")?.end("ended")
    s.children[0]?.exit({ code: 1, signal: null })
    await s.clock.advance(100)
    expect(s.readiness().state).toBe("preparing")
    expect(s.log.filter((line) => line === "launch")).toHaveLength(1)
    await s.clock.advance(10)
    expect(s.log.filter((line) => line === "launch")).toHaveLength(2)
    await s.writeConfig("two")
    expect(s.readiness()).toEqual({ state: "ready" })
  })

  it("fails with a reason after too many restarts", async () => {
    const s = setup()
    s.supervisor.start()
    await settle()
    for (let round = 0; round < 3; round += 1) {
      s.children.at(-1)?.exit({ code: 2, signal: null })
      await s.clock.advance(200)
    }
    expect(s.readiness()).toEqual({
      state: "failed",
      code: "bridge-stopped",
      reason:
        "Proton Mail Bridge stopped and did not come back after 2 restarts (it exited with code 2)",
    })
    await s.clock.advance(10_000)
    expect(s.log.filter((line) => line === "launch")).toHaveLength(3)
  })

  it("restarts Bridge when it does not open its service in time", async () => {
    const s = setup()
    s.supervisor.start()
    await settle()
    await s.clock.advance(1000)
    expect(s.children[0]?.stopped).toBe(true)
    await s.clock.advance(10)
    expect(s.log.filter((line) => line === "launch")).toHaveLength(2)
  })

  it("forgets the restarts after a healthy while", async () => {
    const s = setup()
    s.supervisor.start()
    await settle()
    for (const token of ["a", "b", "c", "d"]) {
      await s.writeConfig(token)
      await s.clock.advance(5000)
      s.connections.get(token)?.end("ended")
      s.children.at(-1)?.exit({ code: 1, signal: null })
      await s.clock.advance(200)
    }
    expect(s.readiness().state).not.toBe("failed")
  })

  it("fails and quits Bridge when Bridge has no keychain", async () => {
    const s = setup()
    s.supervisor.start()
    await settle()
    await s.writeConfig("one")
    s.emit({ kind: "no-keychain" })
    await settle()
    expect(s.readiness()).toEqual({
      state: "failed",
      code: "bridge-keychain",
      reason:
        "Proton Mail Bridge found no keychain it can use, so it would keep its vault without encryption",
    })
    expect(s.log).toContain("quit one")
    expect(s.events).toEqual([])
  })

  it("passes the other events on", async () => {
    const s = setup()
    s.supervisor.start()
    await settle()
    await s.writeConfig("one")
    s.emit({ kind: "sync-started", userId: "u" })
    expect(s.events).toEqual([{ kind: "sync-started", userId: "u" }])
  })

  it("fails when Bridge cannot be set up safely", async () => {
    const s = setup({
      configure: async () => {
        throw new BridgeSetupError(
          "Proton Mail Bridge uses the keychain secret-service",
          "bridge-setup",
        )
      },
    })
    s.supervisor.start()
    await settle()
    await s.writeConfig("one")
    expect(s.readiness()).toEqual({
      state: "failed",
      code: "bridge-setup",
      reason: "Proton Mail Bridge uses the keychain secret-service",
    })
    expect(s.log).toContain("quit one")
  })

  it("stops Bridge and starts nothing more", async () => {
    const s = setup()
    s.supervisor.start()
    await settle()
    await s.writeConfig("one")
    await s.supervisor.stop()
    expect(s.log.slice(-4)).toEqual(["quit one", "close one", "stop", "agent stopped"])
    expect(s.supervisor.connection()).toBeUndefined()
    await s.clock.advance(10_000)
    expect(s.log.filter((line) => line === "launch")).toHaveLength(1)
  })

  it("stops the Bridge that holds the lock when it stops during a self-restart", async () => {
    const s = setup()
    s.supervisor.start()
    await settle()
    await s.writeConfig("one")
    s.connections.get("one")?.end("ended")
    s.children[0]?.exit({ code: 0, signal: null })
    s.lock.held = { pid: 77, ours: true }
    await settle()
    await s.supervisor.stop()
    expect(s.log).toContain("terminate 77")
  })

  it("quits a Bridge whose setup throws, and starts again", async () => {
    const s = setup({
      connected: async () => {
        throw new Error("the accounts could not be read")
      },
    })
    s.supervisor.start()
    await settle()
    await s.writeConfig("one")
    expect(s.log.indexOf("quit one")).toBeGreaterThan(-1)
    expect(s.log.indexOf("quit one")).toBeLessThan(s.log.indexOf("close one"))
    await s.clock.advance(10)
    expect(s.log.filter((line) => line === "launch")).toHaveLength(2)
  })

  it("stops our own leftover Bridge that holds the lock before it starts one", async () => {
    const s = setup()
    s.lock.held = { pid: 55, ours: true }
    s.supervisor.start()
    await settle()
    expect(s.log.slice(0, 4)).toEqual(["prepare", "terminate 55", "verify", "launch"])
  })

  it("fails when another program holds the lock of Bridge", async () => {
    const s = setup()
    s.lock.held = { pid: 66, ours: false }
    s.supervisor.start()
    await settle()
    expect(s.readiness()).toEqual({
      state: "failed",
      code: "bridge-busy",
      reason:
        "another Proton Mail Bridge uses /data/cache/protonmail/bridge-v3/bridge-v3.lock (pid 66)",
    })
    expect(s.children).toEqual([])
  })

  it("fails when the installed bridge changed before a start", async () => {
    const s = setup({
      beforeLaunch: async () => {
        throw new Error("the installed bridge no longer matches its pinned SHA-256")
      },
    })
    s.supervisor.start()
    await settle()
    expect(s.readiness()).toEqual({
      state: "failed",
      code: "bridge-start",
      reason: "the installed bridge no longer matches its pinned SHA-256",
    })
    expect(s.children).toEqual([])
  })

  it("fails and quits when another program uses a mail port of Bridge", async () => {
    const s = setup()
    s.supervisor.start()
    await settle()
    await s.writeConfig("one")
    s.emit({ kind: "port-error", server: "imap" })
    await settle()
    expect(s.readiness()).toEqual({
      state: "failed",
      code: "bridge-ports",
      reason:
        "Proton Mail Bridge could not open its IMAP port 1143, because another program uses it. Stop that program, then restart dsh-bots.",
    })
    expect(s.log).toContain("quit one")
  })

  it("fails and quits when Proton requires a newer Bridge", async () => {
    const s = setup()
    s.supervisor.start()
    await settle()
    await s.writeConfig("one")
    s.emit({ kind: "update-forced", version: "3.30.0" })
    await settle()
    expect(s.readiness()).toEqual({
      state: "failed",
      code: "bridge-update",
      reason: "Proton requires a newer Proton Mail Bridge (3.30.0); update dsh-bots",
    })
    expect(s.log).toContain("quit one")
  })

  it("quits a connection that finishes after it was stopped", async () => {
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const s = setup({
      configure: async () => {
        await gate
      },
    })
    s.supervisor.start()
    await settle()
    await s.writeConfig("one")
    const stopping = s.supervisor.stop()
    release()
    await stopping
    expect(s.log).toContain("quit one")
    expect(s.supervisor.connection()).toBeUndefined()
  })

  it("connects to the new Bridge even when its config comes before the old child exits", async () => {
    const s = setup()
    s.supervisor.start()
    await settle()
    await s.writeConfig("one")
    await s.writeConfig("two")
    expect(s.supervisor.connection()).toBe(s.connections.get("two")?.connection)
    s.connections.get("one")?.end("ended")
    s.children[0]?.exit({ code: 0, signal: null })
    await s.clock.advance(1000)
    expect(s.readiness()).toEqual({ state: "ready" })
    expect(s.log.filter((line) => line === "launch")).toHaveLength(1)
  })
})
