import type { ConnectionProviderFailureCode, ManagedReadinessSource } from "@loutres/dsh-bot-core"
import type { BridgeConnection, BridgeEvent, BridgeServerConfig } from "./api"
import { BridgeSetupError } from "./configure"
import { HostCheckError } from "./host-check"
import { BridgeInstallError } from "./install"
import type { LaunchedProcess, LaunchSpec, ProcessExit } from "./process"
import { createReadinessCell } from "./readiness"
import { parseServerConfig } from "./server-config"

export interface BridgeTiming {
  readonly startMs: number
  readonly adoptMs: number
  readonly restartDelaysMs: readonly number[]
  readonly maxRestarts: number
  readonly healthyMs: number
}

export const BRIDGE_TIMING: BridgeTiming = {
  startMs: 120_000,
  adoptMs: 15_000,
  restartDelaysMs: [2_000, 10_000, 30_000, 60_000, 120_000],
  maxRestarts: 5,
  healthyMs: 10 * 60_000,
}

export interface PreparedBridge {
  readonly launch: LaunchSpec
  readonly serverConfig: string
  readonly socketDirectory: string
  readonly lock: string
}

export interface ServerConfigFile {
  read(path: string): Promise<string | undefined>
  remove(path: string): Promise<void>
  watch(path: string, listener: () => void): () => void
}

export interface BridgeHolder {
  readonly pid: number
  readonly ours: boolean
}

export interface BridgeSupervisorDeps {
  prepare(progress: (step: string) => void, signal: AbortSignal): Promise<PreparedBridge>
  holder(lock: string): Promise<BridgeHolder | undefined>
  terminate(pid: number): Promise<void>
  beforeLaunch(): Promise<void>
  afterStop(): Promise<void>
  launch(spec: LaunchSpec): LaunchedProcess
  readonly config: ServerConfigFile
  connecting(): void
  connect(
    config: BridgeServerConfig,
    onEvent: (event: BridgeEvent) => void,
  ): Promise<BridgeConnection>
  configure(connection: BridgeConnection): Promise<void>
  connected(connection: BridgeConnection): Promise<void>
  event(event: BridgeEvent): void
  later(work: () => void, ms: number): () => void
  readonly timing: BridgeTiming
  warn(message: string): void
}

export interface BridgeSupervisor {
  readonly readiness: ManagedReadinessSource
  connection(): BridgeConnection | undefined
  start(): void
  stop(): Promise<void>
}

const NO_KEYCHAIN =
  "Proton Mail Bridge found no keychain it can use, so it would keep its vault without encryption"

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

const exitText = (exit: ProcessExit) =>
  exit.signal !== null ? `it was stopped by ${exit.signal}` : `it exited with code ${exit.code}`

const updateText = (version: string) =>
  `Proton requires a newer Proton Mail Bridge${version === "" ? "" : ` (${version})`}; update dsh-bots`

type Timer = "start" | "adopt" | "healthy" | "restart"

export function createBridgeSupervisor(deps: BridgeSupervisorDeps): BridgeSupervisor {
  const { timing } = deps
  const readiness = createReadinessCell({
    state: "preparing",
    step: "Preparing Proton Mail Bridge",
  })
  const lifetime = new AbortController()
  const timers = new Map<Timer, () => void>()
  let prepared: PreparedBridge | undefined
  let child: LaunchedProcess | undefined
  let current: { readonly connection: BridgeConnection; readonly token: string } | undefined
  let stopWatching: (() => void) | undefined
  let restarts = 0
  let queue = Promise.resolve()
  let stopped = false
  let failed = false

  const active = () => !stopped && !failed
  const preparing = (step: string) => readiness.set({ state: "preparing", step })
  const cancel = (name: Timer) => {
    timers.get(name)?.()
    timers.delete(name)
  }
  const cancelAll = () => {
    for (const name of [...timers.keys()]) cancel(name)
  }
  const schedule = (name: Timer, ms: number, work: () => void) => {
    cancel(name)
    timers.set(
      name,
      deps.later(() => {
        timers.delete(name)
        work()
      }, ms),
    )
  }

  const quit = async (connection: BridgeConnection | undefined) => {
    if (connection === undefined) return
    await connection.quit().catch(() => {})
    await connection.close().catch(() => {})
  }

  const endHolder = async () => {
    if (prepared === undefined) return
    const holder = await deps.holder(prepared.lock).catch(() => undefined)
    if (holder?.ours === true) await deps.terminate(holder.pid)
  }

  const shutdown = async () => {
    const connection = current?.connection
    current = undefined
    await quit(connection)
    const last = child
    child = undefined
    last?.stop()
    await endHolder().catch((error: unknown) => {
      deps.warn(`bot-connector-proton: could not stop Proton Mail Bridge: ${messageOf(error)}`)
    })
    await last?.exited
    await deps.afterStop().catch((error: unknown) => {
      deps.warn(`bot-connector-proton: could not stop the gpg-agent of Bridge: ${messageOf(error)}`)
    })
  }

  const fail = (code: ConnectionProviderFailureCode, reason: string) => {
    if (!active()) return
    failed = true
    cancelAll()
    stopWatching?.()
    readiness.set({ state: "failed", code, reason })
    void shutdown()
  }

  const failureOf = (error: unknown): { code: ConnectionProviderFailureCode; reason: string } => {
    if (error instanceof HostCheckError) return { code: error.code, reason: error.message }
    if (error instanceof BridgeSetupError) return { code: error.code, reason: error.message }
    if (error instanceof BridgeInstallError)
      return { code: "bridge-install", reason: error.message }
    return { code: "bridge-prepare", reason: messageOf(error) }
  }

  const restart = (reason: string) => {
    if (!active()) return
    cancel("start")
    cancel("adopt")
    cancel("healthy")
    restarts += 1
    if (restarts > timing.maxRestarts) {
      fail(
        "bridge-stopped",
        `Proton Mail Bridge stopped and did not come back after ${timing.maxRestarts} restarts (${reason})`,
      )
      return
    }
    preparing("Starting Proton Mail Bridge again")
    const delays = timing.restartDelaysMs
    const delay = delays[Math.min(restarts - 1, delays.length - 1)] ?? 0
    void shutdown().then(() => schedule("restart", delay, () => void launch()))
  }

  const waitForReturn = (reason: string) => {
    if (!active() || timers.has("adopt")) return
    schedule("adopt", timing.adoptMs, () => restart(reason))
  }

  const lost = (connection: BridgeConnection, reason: string) => {
    if (!active() || current?.connection !== connection) return
    current = undefined
    cancel("healthy")
    preparing("Reconnecting to Proton Mail Bridge")
    waitForReturn(reason)
  }

  const portTrouble = async (connection: BridgeConnection | undefined, server: "imap" | "smtp") => {
    const settings = await connection?.mailServerSettings().catch(() => undefined)
    const port =
      settings === undefined ? "" : ` ${server === "imap" ? settings.imapPort : settings.smtpPort}`
    fail(
      "bridge-ports",
      `Proton Mail Bridge could not open its ${server.toUpperCase()} port${port}, because another program uses it. Stop that program, then restart dsh-bots.`,
    )
  }

  const eventsOf = (connection: () => BridgeConnection | undefined) => (event: BridgeEvent) => {
    if (!active()) return
    switch (event.kind) {
      case "no-keychain":
        fail("bridge-keychain", NO_KEYCHAIN)
        return
      case "update-forced":
        fail("bridge-update", updateText(event.version))
        return
      case "port-error":
        void portTrouble(connection(), event.server)
        return
      default:
        deps.event(event)
    }
  }

  const attempt = async () => {
    if (!active() || prepared === undefined) return
    const text = await deps.config.read(prepared.serverConfig)
    if (text === undefined) return
    let config: BridgeServerConfig
    try {
      config = parseServerConfig(text, prepared.socketDirectory)
    } catch (error) {
      deps.warn(`bot-connector-proton: ${messageOf(error)}`)
      return
    }
    if (current?.token === config.token) return
    if (current === undefined) preparing("Connecting to Proton Mail Bridge")
    let connection: BridgeConnection | undefined
    try {
      deps.connecting()
      connection = await deps.connect(
        config,
        eventsOf(() => connection),
      )
    } catch (error) {
      deps.warn(`bot-connector-proton: ${messageOf(error)}`)
      return
    }
    if (!active()) {
      await quit(connection)
      return
    }
    try {
      if (current === undefined) preparing("Setting up Proton Mail Bridge")
      await deps.configure(connection)
      await deps.connected(connection)
    } catch (error) {
      if (error instanceof BridgeSetupError) {
        current = { connection, token: config.token }
        fail(error.code, error.message)
        return
      }
      deps.warn(`bot-connector-proton: ${messageOf(error)}`)
      await quit(connection)
      restart(messageOf(error))
      return
    }
    if (!active()) {
      await quit(connection)
      return
    }
    const previous = current?.connection
    const opened = connection
    current = { connection: opened, token: config.token }
    void previous?.close().catch(() => {})
    cancel("start")
    cancel("adopt")
    readiness.set({ state: "ready" })
    schedule("healthy", timing.healthyMs, () => {
      restarts = 0
    })
    void opened.ended.then((reason) => lost(opened, reason))
  }

  const enqueue = () => {
    queue = queue.then(attempt).catch((error: unknown) => {
      deps.warn(`bot-connector-proton: ${messageOf(error)}`)
    })
  }

  const launch = async () => {
    if (!active() || prepared === undefined) return
    preparing("Starting Proton Mail Bridge")
    try {
      const holder = await deps.holder(prepared.lock)
      if (holder !== undefined && !holder.ours) {
        fail("bridge-busy", `another Proton Mail Bridge uses ${prepared.lock} (pid ${holder.pid})`)
        return
      }
      if (holder !== undefined) await deps.terminate(holder.pid)
      await deps.beforeLaunch()
    } catch (error) {
      const failure = failureOf(error)
      fail(failure.code === "bridge-prepare" ? "bridge-start" : failure.code, failure.reason)
      return
    }
    if (!active()) return
    await deps.config.remove(prepared.serverConfig)
    if (!active()) return
    const started = deps.launch(prepared.launch)
    child = started
    void started.exited.then((exit) => {
      if (child !== started) return
      child = undefined
      if (current === undefined) waitForReturn(exitText(exit))
    })
    schedule("start", timing.startMs, () => {
      if (current === undefined) restart("it did not open its gRPC service in time")
    })
    enqueue()
  }

  return {
    readiness,
    connection: () => current?.connection,
    start() {
      void (async () => {
        try {
          prepared = await deps.prepare(preparing, lifetime.signal)
        } catch (error) {
          const failure = failureOf(error)
          fail(failure.code, failure.reason)
          return
        }
        if (!active()) return
        stopWatching = deps.config.watch(prepared.serverConfig, enqueue)
        await launch()
      })()
    },
    async stop() {
      if (stopped) return
      stopped = true
      lifetime.abort()
      cancelAll()
      stopWatching?.()
      await queue
      const last = child
      await shutdown()
      if (last !== undefined) await last.exited
    },
  }
}
