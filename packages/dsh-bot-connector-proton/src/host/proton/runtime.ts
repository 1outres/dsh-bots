import { join } from "node:path"
import type { BotManagedConnectionProvider } from "@1outres/dsh-bot-core"
import type { MailAccount } from "@1outres/dsh-bot-mail/imap"
import { serverConfigFile } from "../bridge/config-file"
import { configureBridge } from "../bridge/configure"
import type { Download } from "../bridge/download"
import { bridgeArguments, bridgeEnvironment, type HostEnvironment } from "../bridge/environment"
import { connectBridge } from "../bridge/grpc"
import { checkBridge, checkHost, executablesOn } from "../bridge/host-check"
import { bridgeBinaries, createBridgeInstaller } from "../bridge/install"
import { preparePassStore, stopAgent } from "../bridge/keychain"
import { bridgeLayout, prepareLayout } from "../bridge/layout"
import { lockHolder } from "../bridge/lock-holder"
import { createProcessRunner } from "../bridge/process"
import type { BridgeRelease } from "../bridge/release"
import {
  BRIDGE_TIMING,
  type BridgeSupervisor,
  type BridgeTiming,
  createBridgeSupervisor,
  type PreparedBridge,
} from "../bridge/supervisor"
import { protonProvider } from "./provider"
import { createProtonState } from "./state"

export interface ProtonRuntimeOptions {
  readonly dataDirectory: string
  readonly release: BridgeRelease
  readonly protoPath: string
  readonly host: HostEnvironment
  readonly parentPid: number
  readonly uid: number
  readonly platform: string
  readonly arch: string
  readonly download: Download
  exists(path: string): Promise<boolean>
  later(work: () => void, ms: number): () => void
  now(): number
  newId(): string
  warn(message: string): void
  readonly timing?: BridgeTiming
  readonly answerMs?: number
  readonly usersMs?: number
}

export interface ProtonRuntime {
  readonly provider: BotManagedConnectionProvider<MailAccount>
  readonly supervisor: BridgeSupervisor
  start(): void
  stop(): Promise<void>
}

const ANSWER_MS = 90_000
const USERS_MS = 5 * 60_000

export function createProtonRuntime(options: ProtonRuntimeOptions): ProtonRuntime {
  const runner = createProcessRunner({ later: options.later })
  const installer = createBridgeInstaller({
    release: options.release,
    directory: options.dataDirectory,
    download: options.download,
    uid: options.uid,
  })
  const layout = bridgeLayout(options.dataDirectory, options.host)
  const environment = bridgeEnvironment(layout, options.host)
  let installed: string | undefined
  let agentTools: { readonly gpgconf: string } | undefined
  const prepare = async (
    progress: (step: string) => void,
    signal: AbortSignal,
  ): Promise<PreparedBridge> => {
    progress("Checking the Host for Proton Mail Bridge")
    const tools = await checkHost({
      platform: options.platform,
      arch: options.arch,
      exists: options.exists,
      findExecutable: executablesOn(options.host.path),
    })
    agentTools = tools
    const binary = await installer.install(progress, signal)
    installed = binary
    await prepareLayout(layout, options.uid)
    progress("Checking that Proton Mail Bridge can run on the Host")
    await checkBridge(
      runner,
      tools,
      { binary, version: options.release.version, environment, cwd: layout.home },
      signal,
    )
    progress("Preparing the pass store of Proton Mail Bridge")
    await preparePassStore(
      {
        runner,
        gpg: tools.gpg,
        pass: tools.pass,
        gpgconf: tools.gpgconf,
        environment,
        cwd: layout.home,
      },
      signal,
    )
    return {
      launch: {
        program: binary,
        args: bridgeArguments(options.parentPid),
        env: environment,
        cwd: layout.home,
      },
      serverConfig: layout.serverConfig,
      socketDirectory: layout.tmp,
      lock: layout.lock,
    }
  }
  let supervisor: BridgeSupervisor | undefined
  const state = createProtonState({
    calls: () => supervisor?.connection(),
    certificates: layout.certificates,
    newId: options.newId,
    later: options.later,
    answerMs: options.answerMs ?? ANSWER_MS,
    usersMs: options.usersMs ?? USERS_MS,
    warn: options.warn,
  })
  const running = createBridgeSupervisor({
    prepare,
    holder: (lock) => lockHolder(lock, bridgeBinaries(options.dataDirectory)),
    terminate: (pid) => runner.terminate(pid),
    beforeLaunch: async () => {
      if (installed === undefined) throw new Error("Proton Mail Bridge is not installed")
      await installer.verify(installed)
    },
    afterStop: async () => {
      if (agentTools === undefined) return
      await stopAgent(
        { runner, gpgconf: agentTools.gpgconf, environment, cwd: layout.home },
        new AbortController().signal,
      )
    },
    launch: (spec) => runner.launch(spec),
    config: serverConfigFile,
    connecting: () => state.connecting(),
    connect: (config, onEvent) =>
      connectBridge({ config, protoPath: options.protoPath, now: options.now, onEvent }),
    configure: (connection) =>
      configureBridge(connection, {
        version: options.release.version,
        insecureVault: () => options.exists(join(layout.settings, "insecure")),
      }),
    connected: (connection) => state.connected(connection),
    event: state.event,
    later: options.later,
    timing: options.timing ?? BRIDGE_TIMING,
    warn: options.warn,
  })
  supervisor = running
  return {
    provider: protonProvider(running.readiness, state),
    supervisor: running,
    start: () => running.start(),
    stop: () => running.stop(),
  }
}
