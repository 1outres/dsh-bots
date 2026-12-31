import type {
  BotEnvironment,
  BotEnvironmentAllowance,
  BotEnvironmentNotice,
  BotEnvironmentSpec,
  BotEnvironmentTarget,
  EnsureOptions,
  EnvironmentPhase,
  ProblemFix,
} from "@loutres/dsh-bot-core"
import type {
  Attachment,
  GuestChannel,
  InstanceChange,
  InstanceRecord,
  InstanceShape,
  Tagged,
  VmBackend,
  WorkspaceRecord,
} from "./backend/contract"
import { CONFIG_BOT_ID, CONFIG_ORPHANED, CONFIG_OWNER } from "./backend/tags"
import { BOOT_FINISHED, isCanonicalPath, userDataText } from "./cloud-init"
import { type EgressReport, egressProbeScript, egressReportOf } from "./egress-probe"
import { botCheckScript } from "./exit/bot-check"
import { type BotExits, type BotVm, createBotRoutes } from "./exit/bot-route"
import {
  type ArtifactDigest,
  digestScript,
  digestsOf,
  driftOf,
  restoreHomeScript,
  savedHomeDirOf,
  saveHomeScript,
  stampOf,
} from "./guest-home"
import { checkInstanceName, type GuestProxy, proxyCommandOf } from "./guest-transport"
import type { ImageGate } from "./image/manager"
import { createLimiter } from "./limit"
import {
  environmentRows,
  hostAliasOf,
  ISOLATED_SERVICES,
  type RowSettings,
  TOOL_EXECUTIONS,
} from "./rows"
import { createSerializer } from "./serial"
import { knownHostsText, MANAGED_HEADER, shellQuote, sshConfigText } from "./ssh-config"
import {
  ownedVolume,
  type VolumePlan,
  volumeNameOf,
  volumePlan,
  wholeGiBOf,
} from "./workspace-volume"

export { CONFIG_BOT_ID, CONFIG_ORPHANED, CONFIG_OWNER }

export const ENVIRONMENT_ID = "incus-vm"

export const sshConfigDirOf = (stateDir: string) => `${stateDir}/ssh`

export interface EnvironmentFiles {
  read(path: string): Promise<string | undefined>
  write(path: string, content: string, mode: number): Promise<void>
  mkdir(path: string, mode: number): Promise<void>
  remove(path: string): Promise<void>
}

export interface CommandResult {
  readonly code: number
  readonly stdout: string
  readonly stderr: string
}

export type RunCommand = (
  file: string,
  args: readonly string[],
  options?: { readonly signal?: AbortSignal; readonly timeoutMs?: number },
) => Promise<CommandResult>

export interface EnvironmentDeps {
  readonly backend: () => Promise<VmBackend>
  readonly image: ImageGate
  readonly exits: BotExits
  readonly place: (signal?: AbortSignal) => Promise<string>
  readonly egress: (botId: string, report: EgressReport) => void
  readonly hostRipgrep: () => Promise<string>
  readonly files: EnvironmentFiles
  readonly run: RunCommand
  readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>
  readonly now: () => number
  readonly log: (message: string) => void
}

export interface EnvironmentSettings extends RowSettings {
  readonly stateDir: string
  readonly owner: string
  readonly orphanGraceMs: number
  readonly instancePrefix: string
  readonly image: string
  readonly rootDiskGiB: number
  readonly guestUser: string
  readonly guestProxy: GuestProxy
  readonly guestRipgrep: string
  readonly readyTimeoutMs: number
  readonly probeIntervalMs: number
  readonly maxConcurrentProvisions: number
}

interface SavedHomeLeft {
  readonly path: string
  readonly reason: string
}

interface BotState {
  readonly version: 1
  readonly place?: string
  readonly restore?: string
  readonly leftover?: SavedHomeLeft
}

interface Elsewhere {
  readonly was?: string
  readonly here: string
}

interface StaleImage {
  readonly image: string
  readonly current: string
}

const BOT_ID = /^[a-zA-Z0-9][a-zA-Z0-9-]*$/
const INSTANCE_PREFIX = /^[a-zA-Z][a-zA-Z0-9-]*$/
const ALIAS_PREFIX = /^[a-zA-Z0-9][a-zA-Z0-9_.@-]*$/
const MAX_INSTANCE_NAME = 63
const WARM_UP_MIN_MS = 120_000
const WARM_UP_LOG_MS = 5_000
const EGRESS_PROBE_TIMEOUT_MS = 30_000
const ROUTE_PROBE_TIMEOUT_MS = 60_000
const SAVE_HOME_TIMEOUT_MS = 1_800_000
const FAULT_INTERVAL_MS = 60_000
const SHORT_FINGERPRINT = 12
const SSH_FAILURE = 255

export interface VmEnvironment extends BotEnvironment {
  capacity(botId: string, signal?: AbortSignal): Promise<BotEnvironmentAllowance>
  onChange(listener: (botId: string) => void): () => void
  poll(signal?: AbortSignal): Promise<void>
  reconcile(keep: Iterable<string>, signal?: AbortSignal): Promise<ReconcileResult>
  openGuest(instance: string, signal?: AbortSignal): Promise<GuestChannel>
  rehome(): void
  exitChanged(exitId: string): void
  checkRoutes(): Promise<void>
  instanceOf(botId: string): string
  fault(botId: string, reason: string): void
  readonly upkeep: NonNullable<BotEnvironment["upkeep"]>
}

export interface ReconcileResult {
  readonly marked: readonly string[]
  readonly removed: readonly string[]
}

export function createVmEnvironment(
  settings: EnvironmentSettings,
  deps: EnvironmentDeps,
): VmEnvironment {
  if (!INSTANCE_PREFIX.test(settings.instancePrefix)) {
    throw new Error(`instancePrefix "${settings.instancePrefix}" cannot start a VM name`)
  }
  if (!ALIAS_PREFIX.test(settings.hostAliasPrefix)) {
    throw new Error(`hostAliasPrefix "${settings.hostAliasPrefix}" cannot start an SSH host alias`)
  }
  if (settings.owner === "") throw new Error("owner must not be empty")
  if (!isCanonicalPath(settings.workspace)) {
    throw new Error(`workspace "${settings.workspace}" is not a canonical absolute path`)
  }
  if (!Number.isSafeInteger(settings.rootDiskGiB) || settings.rootDiskGiB < 1) {
    throw new Error(
      `rootDiskGiB must be a positive whole number of GiB, not ${settings.rootDiskGiB}`,
    )
  }
  const serial = createSerializer()
  const provisions = createLimiter(settings.maxConcurrentProvisions)
  const seen = new Set<string>()
  const healthy = new Set<string>()
  let polling = false
  const busy = new Map<string, number>()
  const missed = new Set<string>()
  const forced = new Set<string>()
  const elsewhere = new Map<string, Elsewhere>()
  const faults = new Map<string, number>()
  const staleImages = new Map<string, StaleImage>()
  const leftovers = new Map<string, SavedHomeLeft>()
  const listeners = new Set<(botId: string) => void>()
  const { files } = deps
  const routes = createBotRoutes({ exits: deps.exits, log: deps.log })
  const botsDir = `${settings.stateDir}/bots`
  const sshDir = sshConfigDirOf(settings.stateDir)

  const paths = (botId: string) => {
    const dir = `${botsDir}/${botId}`
    return {
      dir,
      state: `${dir}/state.json`,
      key: `${dir}/id_ed25519`,
      hostKey: `${dir}/ssh_host_ed25519_key`,
      knownHosts: `${dir}/known_hosts`,
      conf: `${sshDir}/${botId}.conf`,
    }
  }

  const instanceOf = (botId: string) => `${settings.instancePrefix}${botId}`
  const volumeOf = (botId: string) => volumeNameOf(instanceOf(botId))
  const shapeOf = (
    botId: string,
    spec: BotEnvironmentTarget["spec"],
    attachment: Attachment,
  ): InstanceShape => ({
    name: instanceOf(botId),
    resources: { cpus: spec.cpus, memoryMiB: spec.memoryMiB, rootDiskGiB: settings.rootDiskGiB },
    workspace: volumeOf(botId),
    attachment,
  })

  async function placement(signal?: AbortSignal): Promise<VmBackend> {
    const backend = await deps.backend()
    const check = await backend.check(signal)
    if (check.ok) return backend
    throw new Error(
      `${backend.where} cannot hold bot VMs: ${check.problems.map((problem) => `${problem.message}${fixText(problem.fix)}`).join("; ")}`,
    )
  }

  function checkId(botId: string): void {
    if (!BOT_ID.test(botId) || instanceOf(botId).length > MAX_INSTANCE_NAME) {
      throw new Error(`bot id "${botId}" cannot name a VM`)
    }
  }

  async function readState(botId: string): Promise<BotState | undefined> {
    const text = await files.read(paths(botId).state)
    if (text === undefined) return undefined
    let value: unknown
    try {
      value = JSON.parse(text)
    } catch {
      return undefined
    }
    const state = stateOf(value)
    if (state?.leftover === undefined) leftovers.delete(botId)
    else leftovers.set(botId, state.leftover)
    return state
  }

  async function writeState(botId: string, state: BotState): Promise<void> {
    await files.write(paths(botId).state, `${JSON.stringify(state, null, 2)}\n`, 0o600)
    if (state.leftover === undefined) leftovers.delete(botId)
    else leftovers.set(botId, state.leftover)
  }

  async function keyPair(path: string, comment: string, mayCreate: boolean, signal?: AbortSignal) {
    let privateKey = await files.read(path)
    let publicKey = await files.read(`${path}.pub`)
    if (privateKey !== undefined && publicKey === undefined) {
      const derived = await deps.run("ssh-keygen", ["-y", "-f", path], { signal })
      if (derived.code !== 0)
        throw new Error(`ssh-keygen -y ${path} failed: ${derived.stderr.trim()}`)
      publicKey = `${derived.stdout.trim()} ${comment}\n`
      await files.write(`${path}.pub`, publicKey, 0o600)
    }
    if (privateKey === undefined || publicKey === undefined) {
      if (!mayCreate) {
        throw new Error(
          `${path} is missing while its VM exists; delete the VM to provision it again`,
        )
      }
      await files.remove(path)
      await files.remove(`${path}.pub`)
      const result = await deps.run(
        "ssh-keygen",
        ["-q", "-t", "ed25519", "-N", "", "-C", comment, "-f", path],
        { signal },
      )
      if (result.code !== 0) throw new Error(`ssh-keygen failed: ${result.stderr.trim()}`)
      privateKey = await files.read(path)
      publicKey = await files.read(`${path}.pub`)
      if (privateKey === undefined || publicKey === undefined) {
        throw new Error(`ssh-keygen did not write ${path}`)
      }
    }
    return { privateKey, publicKey: publicKey.trim() }
  }

  async function start(
    backend: VmBackend,
    instance: InstanceRecord,
    signal?: AbortSignal,
  ): Promise<void> {
    if (instance.status === "running") return
    deps.log(
      instance.status === "frozen"
        ? `unfreezing ${instance.name}`
        : `starting ${instance.name} (was ${instance.statusText})`,
    )
    await backend.instances.start(instance.name, signal)
  }

  const sshArgs = (alias: string, command: string) => [
    "-F",
    paths(alias.slice(settings.hostAliasPrefix.length)).conf,
    "-o",
    "BatchMode=yes",
    "-o",
    "StrictHostKeyChecking=yes",
    "-o",
    "ConnectTimeout=10",
    alias,
    command,
  ]

  async function waitForSsh(alias: string, signal?: AbortSignal): Promise<void> {
    const workspace = shellQuote(settings.workspace)
    const deadline = deps.now() + settings.readyTimeoutMs
    let last = ""
    for (;;) {
      signal?.throwIfAborted()
      const result = await deps.run(
        "ssh",
        sshArgs(
          alias,
          `test -e ${BOOT_FINISHED} && mountpoint -q ${workspace} && test -w ${workspace}`,
        ),
        { signal, timeoutMs: 30_000 },
      )
      if (result.code === 0) return warmUp(alias, deadline, signal)
      last =
        result.code === SSH_FAILURE
          ? `did not answer over SSH: ${result.stderr.trim()}`
          : `answers over SSH but cloud-init has not finished, or ${settings.workspace} is not the mounted workspace volume ${settings.guestUser} can write (exit ${result.code})`
      if (deps.now() >= deadline) {
        throw new Error(
          `the bot VM (${alias}) is not ready within ${settings.readyTimeoutMs} ms: it ${last}`,
        )
      }
      await deps.sleep(settings.probeIntervalMs, signal)
    }
  }

  async function warmUp(alias: string, deadline: number, signal?: AbortSignal): Promise<void> {
    const started = deps.now()
    const command = `cd ${shellQuote(settings.workspace)} && ${shellQuote(settings.guestNode)} --disable-sigusr1 ${shellQuote(settings.helper)} </dev/null >/dev/null 2>&1; exit 0`
    const result = await deps.run("ssh", sshArgs(alias, command), {
      signal,
      timeoutMs: Math.max(deadline - started, WARM_UP_MIN_MS),
    })
    signal?.throwIfAborted()
    const took = deps.now() - started
    if (result.code !== 0) {
      deps.log(
        `warming up the SSH helper of ${alias} failed (exit ${result.code}): ${result.stderr.trim()}`,
      )
    } else if (took >= WARM_UP_LOG_MS) {
      deps.log(`the SSH helper of ${alias} took ${took} ms to start for the first time`)
    }
  }

  const tagged = (record: Tagged, botId: string) =>
    record.botId === botId && record.owner === settings.owner
  const ours = (instance: InstanceRecord, botId: string) =>
    instance.name === instanceOf(botId) && tagged(instance, botId)
  const oursVolume = (volume: WorkspaceRecord, botId: string) =>
    volume.name === volumeOf(botId) && tagged(volume, botId)
  const nowText = () => new Date(deps.now()).toISOString()

  async function removeConf(botId: string): Promise<void> {
    const conf = paths(botId).conf
    const text = await files.read(conf)
    if (text?.startsWith(`${MANAGED_HEADER}\n`)) await files.remove(conf)
  }

  async function forgetFiles(botId: string): Promise<void> {
    await removeConf(botId)
    await files.remove(paths(botId).dir)
  }

  async function markVolume(
    backend: VmBackend,
    botId: string,
    signal?: AbortSignal,
  ): Promise<void> {
    const volume = await backend.workspaces.get(volumeOf(botId), signal)
    if (volume === undefined || !oursVolume(volume, botId) || volume.orphanedSince !== undefined)
      return
    await backend.workspaces.markOrphaned(volume.name, nowText(), signal)
  }

  const vmOf = (backend: VmBackend, botId: string): BotVm => {
    const alias = hostAliasOf(settings, botId)
    return {
      botId,
      name: instanceOf(botId),
      backend,
      async reachable(signal) {
        await writeConf(botId)
        await waitForSsh(alias, signal)
      },
      async probe(signal) {
        const answer = await deps.run("ssh", sshArgs(alias, botCheckScript()), {
          signal,
          timeoutMs: ROUTE_PROBE_TIMEOUT_MS,
        })
        signal?.throwIfAborted()
        return answer
      },
    }
  }

  async function writeConf(botId: string): Promise<void> {
    const file = paths(botId)
    await files.write(
      file.conf,
      sshConfigText({
        alias: hostAliasOf(settings, botId),
        proxyCommand: proxyCommandOf(settings.guestProxy, instanceOf(botId)),
        user: settings.guestUser,
        identityFile: file.key,
        knownHostsFile: file.knownHosts,
      }),
      0o600,
    )
  }

  function requireOurs(
    backend: VmBackend,
    botId: string,
    instance: InstanceRecord | undefined,
    state: BotState | undefined,
  ): void {
    if (instance === undefined) return
    if (!ours(instance, botId)) {
      throw new Error(
        `the VM "${instance.name}" exists in ${backend.where} but was not created by this installation for bot ${botId} (${CONFIG_OWNER} differs); rename or delete it`,
      )
    }
    if (state === undefined) {
      throw new Error(
        `the VM "${instance.name}" exists in ${backend.where} but its state under ${paths(botId).dir} is missing; delete it there to provision it again`,
      )
    }
  }

  async function ensureOnce(target: BotEnvironmentTarget, options: EnsureOptions): Promise<void> {
    const { signal } = options
    const report = (phase: EnvironmentPhase) => options.progress?.(phase)
    const botId = target.id
    const name = instanceOf(botId)
    const alias = hostAliasOf(settings, botId)
    const file = paths(botId)
    const backend = await placement(signal)
    await files.mkdir(settings.stateDir, 0o700)
    await files.mkdir(file.dir, 0o700)
    await files.mkdir(sshDir, 0o700)

    const state = await readState(botId)
    const vm = vmOf(backend, botId)
    const found = await backend.instances.get(name, signal)
    requireOurs(backend, botId, found, state)
    const attachment = await routes.settle(vm, target.route, signal)
    const instance = found === undefined ? undefined : await backend.instances.get(name, signal)
    const volume = await backend.workspaces.get(volumeOf(botId), signal)
    const here = await deps.place(signal)
    if (
      instance === undefined &&
      volume === undefined &&
      state !== undefined &&
      state.place !== here &&
      !forced.has(botId)
    ) {
      elsewhere.set(botId, { ...(state.place === undefined ? {} : { was: state.place }), here })
      throw new Error(
        state.place === undefined
          ? `bot ${botId} had a VM before, but neither its VM nor its workspace volume is in ${backend.where}: they are on another VM host, or both were deleted. Choose the VM host that holds them, or create the VM here with an empty workspace from the bot's VM page`
          : `bot ${botId}'s VM and workspace were made on another VM host (${state.place}), not in ${backend.where}. Choose that VM host again, or create the VM here with an empty workspace from the bot's VM page`,
      )
    }
    elsewhere.delete(botId)
    const volumeChange = volumePlan(volume, target.spec.diskGiB, (found) =>
      oursVolume(found, botId),
    )
    if (volumeChange.kind === "larger") {
      deps.log(
        `${volumeOf(botId)} is ${volumeChange.sizeText}, larger than the spec's ${target.spec.diskGiB}GiB; keeping it (a disk does not shrink)`,
      )
    }
    if (volume?.orphanedSince !== undefined) {
      deps.log(`${volume.name} belongs to an existing bot again; clearing its orphan mark`)
      await backend.workspaces.markOrphaned(volume.name, undefined, signal)
    }

    const fresh = instance === undefined
    const client = await keyPair(file.key, alias, fresh, signal)
    const host = await keyPair(file.hostKey, `${alias} host key`, fresh, signal)
    await files.write(file.knownHosts, knownHostsText(alias, host.publicKey), 0o600)

    const shape = shapeOf(botId, target.spec, attachment)
    const existing =
      instance === undefined
        ? undefined
        : { instance, change: await backend.instances.change(shape, signal) }
    const needsBoot =
      existing === undefined ||
      existing.instance.status !== "running" ||
      stopsFor(existing.instance, existing.change, volumeChange)
    const bring = () =>
      bringUp(
        { backend, target, shape, existing, volumeChange, keys: { client, host } },
        report,
        signal,
      )
    if (existing !== undefined && forced.has(botId)) report("updating")
    let imported = false
    if (existing === undefined) {
      await deps.image.ready(signal, () => {
        imported = true
        report("image")
      })
    }
    let outcome: BringUpOutcome
    if (needsBoot) {
      if (!imported) report("queued")
      outcome = await provisions.run(bring, signal)
    } else outcome = await bring()
    if (outcome.kind === "ready") {
      forced.delete(botId)
      const after = await readState(botId)
      if (after !== undefined && after.place !== here) {
        await writeState(botId, { ...after, place: here })
      }
      await routes.release(botId, attachment)
      await routes.settled(vm, attachment)
      return
    }
    report("updating")
    await deps.image.ready(signal, () => {})
    await provisions.run(
      () => recreate({ backend, target, shape, keys: { client, host } }, outcome.reason, signal),
      signal,
    )
    await routes.release(botId, attachment)
    await routes.settled(vm, attachment)
  }

  const stopsFor = (instance: InstanceRecord, change: InstanceChange, volume: VolumePlan) =>
    instance.status !== "stopped" && (change.kind === "restart" || volume.kind === "grow")

  async function applyVolume(
    backend: VmBackend,
    botId: string,
    change: VolumePlan,
    diskGiB: number,
    signal?: AbortSignal,
  ): Promise<void> {
    if (change.kind === "create") {
      deps.log(`creating the workspace volume ${volumeOf(botId)} (${diskGiB}GiB)`)
      await backend.workspaces.create(
        {
          name: volumeOf(botId),
          botId,
          owner: settings.owner,
          description: `dsh bot ${botId} workspace`,
          sizeGiB: diskGiB,
        },
        signal,
      )
    } else if (change.kind === "grow") {
      deps.log(`growing the workspace volume ${volumeOf(botId)} to ${change.sizeGiB}GiB`)
      await backend.workspaces.grow(volumeOf(botId), change.sizeGiB, signal)
    }
  }

  async function reconfigureInstance(
    backend: VmBackend,
    work: {
      readonly instance: InstanceRecord
      readonly change: InstanceChange
      readonly shape: InstanceShape
      readonly botId: string
      readonly volume: VolumePlan
      readonly diskGiB: number
    },
    signal?: AbortSignal,
  ): Promise<InstanceRecord> {
    const { instance, change, volume } = work
    const { name } = instance
    const grows = volume.kind === "grow"
    if (change.kind === "none" && !grows) return instance
    const stop = stopsFor(instance, change, volume)
    const what = [
      ...(change.kind === "none" ? [] : change.what),
      ...(grows ? [`workspace ${work.diskGiB}GiB`] : []),
    ]
    deps.log(`${name}: ${what.join(", ") || "own config"}${stop ? " (restarts the VM)" : ""}`)
    if (stop) await backend.instances.stop(name, signal)
    try {
      if (change.kind !== "none") await backend.instances.conform(work.shape, signal)
      await applyVolume(backend, work.botId, volume, work.diskGiB, signal)
    } catch (error) {
      if (stop) await backend.instances.start(name)
      throw error
    }
    const updated = await backend.instances.get(name, signal)
    if (updated === undefined) throw new Error(`the VM "${name}" disappeared`)
    return updated
  }

  type BringUpOutcome =
    | { readonly kind: "ready" }
    | { readonly kind: "outdated"; readonly reason: string }

  interface BringUp {
    readonly backend: VmBackend
    readonly target: BotEnvironmentTarget
    readonly shape: InstanceShape
    readonly existing:
      | { readonly instance: InstanceRecord; readonly change: InstanceChange }
      | undefined
    readonly volumeChange: VolumePlan
    readonly keys: {
      client: { publicKey: string }
      host: { privateKey: string; publicKey: string }
    }
  }

  async function bringUp(
    work: BringUp,
    report: (phase: EnvironmentPhase) => void,
    signal?: AbortSignal,
  ): Promise<BringUpOutcome> {
    const { backend, target, shape, existing, volumeChange, keys } = work
    const botId = target.id
    const name = instanceOf(botId)
    const alias = hostAliasOf(settings, botId)
    let instance: InstanceRecord | undefined
    if (existing === undefined) {
      await writeState(botId, {
        ...(await readState(botId)),
        version: 1,
        place: await deps.place(signal),
      })
      report("creating")
      await applyVolume(backend, botId, volumeChange, target.spec.diskGiB, signal)
      deps.log(`creating ${name} for bot ${target.id} (${target.name})`)
      await backend.instances.create(
        {
          ...shape,
          botId,
          owner: settings.owner,
          description: `dsh bot ${target.id}`,
          image: settings.image,
          userData: userDataText({
            sshd: backend.guest.sshd,
            workspaceDevice: backend.workspaceDevice,
            user: settings.guestUser,
            workspace: settings.workspace,
            authorizedKey: keys.client.publicKey,
            hostPrivateKey: keys.host.privateKey,
            hostPublicKey: keys.host.publicKey,
          }),
        },
        signal,
      )
      instance = await backend.instances.get(name, signal)
      if (instance === undefined) throw new Error(`${backend.where} did not create "${name}"`)
      report("booting")
    } else {
      if (existing.instance.orphanedSince !== undefined) {
        deps.log(`${name} belongs to an existing bot again; clearing its orphan mark`)
        await backend.instances.markOrphaned(name, undefined, signal)
      }
      instance = await reconfigureInstance(
        backend,
        {
          instance: existing.instance,
          change: existing.change,
          shape,
          botId,
          volume: volumeChange,
          diskGiB: target.spec.diskGiB,
        },
        signal,
      )
      if (instance.status !== "running") report("booting")
    }
    const vm = vmOf(backend, botId)
    const { attachment } = shape
    const address =
      attachment.kind === "exit"
        ? await routes.beforeStart(vm, attachment, instance.status === "running", signal)
        : undefined
    await start(backend, instance, signal)

    report("connecting")
    await writeConf(botId)
    try {
      await waitForSsh(alias, signal)
    } catch (error) {
      if (existing === undefined || signal?.aborted) throw error
      throw new Error(
        `${messageOf(error)}; the VM is kept as it is: its home folder cannot be saved while SSH does not answer, so it is not created again`,
        { cause: error },
      )
    }
    await backend.instances.settle(name, signal)
    const drift = await artifactDrift(alias, target, signal)
    if (existing === undefined && drift.length > 0) {
      throw new Error(
        `the bot VM (${alias}) was just created from the base image ${settings.image}, but ${drift.join(", ")}: that image does not hold what this version of dsh-bots needs; import the base image this version names (infra/release.env) and try again`,
      )
    }
    if (drift.length > 0) {
      return { kind: "outdated", reason: `it is out of date (${drift.join(", ")})` }
    }
    if (existing !== undefined && forced.has(botId)) {
      return { kind: "outdated", reason: "you asked to create it again" }
    }
    await putHomeBack(botId, alias, signal)
    await linkHostRipgrep(alias, signal)
    if (attachment.kind === "exit" && address !== undefined) {
      const seen = await routes.confirm(vm, attachment, address, signal)
      deps.egress(botId, egressReportOf(seen, deps.now()))
    } else {
      await measureEgress(botId, alias, signal)
    }
    await checkImage(backend, botId, existing === undefined, signal)
    return { kind: "ready" }
  }

  function expectedArtifacts(target: BotEnvironmentTarget): readonly ArtifactDigest[] {
    const helper = { path: settings.helper, sha256: settings.helperHash }
    return target.toolExecution === "ptc"
      ? [helper, { path: settings.ptcBootstrap, sha256: settings.ptcBootstrapHash }]
      : [helper]
  }

  async function artifactDrift(
    alias: string,
    target: BotEnvironmentTarget,
    signal?: AbortSignal,
  ): Promise<readonly string[]> {
    const expected = expectedArtifacts(target)
    const result = await deps.run(
      "ssh",
      sshArgs(alias, digestScript(expected.map((artifact) => artifact.path))),
      { signal, timeoutMs: 30_000 },
    )
    signal?.throwIfAborted()
    if (result.code === SSH_FAILURE) {
      throw new Error(
        `the bot VM (${alias}) stopped answering over SSH while its files were checked: ${result.stderr.trim()}`,
      )
    }
    return driftOf(expected, digestsOf(result.stdout))
  }

  async function recreate(
    work: Omit<BringUp, "existing" | "volumeChange">,
    reason: string,
    signal?: AbortSignal,
  ): Promise<void> {
    const { backend, target } = work
    const botId = target.id
    const name = instanceOf(botId)
    const alias = hostAliasOf(settings, botId)
    const dir = savedHomeDirOf(settings.workspace, stampOf(deps.now()))
    deps.log(`${name} must be created again: ${reason}; saving its home folder to ${dir}`)
    const saved = await deps.run("ssh", sshArgs(alias, saveHomeScript(dir, settings.workspace)), {
      signal,
      timeoutMs: SAVE_HOME_TIMEOUT_MS,
    })
    signal?.throwIfAborted()
    if (saved.code !== 0) {
      throw new Error(
        `the bot VM (${alias}) must be created again because ${reason}, but its home folder could not be saved to ${dir} (exit ${saved.code}): ${saved.stderr.trim()}; the VM is kept as it is`,
      )
    }
    await writeState(botId, { ...(await readState(botId)), version: 1, restore: dir })
    deps.log(
      `deleting ${name} to create it again from ${settings.image}; its workspace volume stays`,
    )
    await backend.instances.remove(name, signal)
    forced.delete(botId)
    staleImages.delete(botId)
    const volume = await backend.workspaces.get(volumeOf(botId), signal)
    const outcome = await bringUp(
      {
        ...work,
        existing: undefined,
        volumeChange: volumePlan(volume, target.spec.diskGiB, (found) => oursVolume(found, botId)),
      },
      () => {},
      signal,
    )
    if (outcome.kind !== "ready") {
      throw new Error(
        `the bot VM (${alias}) was created again but is still not ready: ${outcome.reason}`,
      )
    }
  }

  async function putHomeBack(botId: string, alias: string, signal?: AbortSignal): Promise<void> {
    const state = await readState(botId)
    if (state?.restore !== undefined) {
      const dir = state.restore
      const result = await deps.run(
        "ssh",
        sshArgs(alias, restoreHomeScript(dir, settings.workspace)),
        { signal, timeoutMs: SAVE_HOME_TIMEOUT_MS },
      )
      signal?.throwIfAborted()
      if (result.code === 0) {
        deps.log(`put the saved home folder back into ${alias} and removed ${dir}`)
        await writeState(botId, {
          version: 1,
          ...(state.place === undefined ? {} : { place: state.place }),
          ...(state.leftover === undefined ? {} : { leftover: state.leftover }),
        })
        return
      }
      const reason = `exit ${result.code}: ${result.stderr.trim()}`
      deps.log(
        `could not put the saved home folder back into ${alias} (${reason}); it is kept in ${dir}`,
      )
      await writeState(botId, {
        version: 1,
        ...(state.place === undefined ? {} : { place: state.place }),
        leftover: { path: dir, reason },
      })
      return
    }
    if (state?.leftover === undefined) return
    const result = await deps.run(
      "ssh",
      sshArgs(alias, `test -e ${shellQuote(state.leftover.path)}`),
      {
        signal,
        timeoutMs: 30_000,
      },
    )
    signal?.throwIfAborted()
    if (result.code === 1) {
      await writeState(botId, {
        version: 1,
        ...(state.place === undefined ? {} : { place: state.place }),
      })
    }
  }

  async function checkImage(
    backend: VmBackend,
    botId: string,
    created: boolean,
    signal?: AbortSignal,
  ): Promise<void> {
    if (created) {
      staleImages.delete(botId)
      return
    }
    const [base, current] = await Promise.all([
      backend.instances.baseImage(instanceOf(botId), signal),
      backend.images.target(settings.image, signal),
    ])
    if (base === undefined || current === undefined || base === current) {
      staleImages.delete(botId)
      return
    }
    staleImages.set(botId, {
      image: base.slice(0, SHORT_FINGERPRINT),
      current: current.slice(0, SHORT_FINGERPRINT),
    })
  }

  function noticesOf(botId: string): readonly BotEnvironmentNotice[] {
    const stale = staleImages.get(botId)
    const leftover = leftovers.get(botId)
    const away = elsewhere.get(botId)
    return [
      ...(away === undefined ? [] : [{ kind: "elsewhere" as const, ...away }]),
      ...(stale === undefined ? [] : [{ kind: "stale-image" as const, ...stale }]),
      ...(leftover === undefined ? [] : [{ kind: "restore-failed" as const, ...leftover }]),
    ]
  }

  const askAgain = (botId: string) => {
    for (const listener of [...listeners]) listener(botId)
  }

  async function measureEgress(botId: string, alias: string, signal?: AbortSignal): Promise<void> {
    const result = await deps.run("ssh", sshArgs(alias, egressProbeScript()), {
      signal,
      timeoutMs: EGRESS_PROBE_TIMEOUT_MS,
    })
    signal?.throwIfAborted()
    const report =
      result.code === 0
        ? egressReportOf(result.stdout, deps.now())
        : {
            state: "unmeasured" as const,
            at: deps.now(),
            reason: `the probe failed (exit ${result.code}): ${result.stderr.trim()}`,
          }
    if (report.state === "open") {
      deps.log(
        `${alias} reaches ${report.reached.join(", ")}; the VM host's egress ACL lets that through`,
      )
    } else if (report.state === "unmeasured") {
      deps.log(`measuring the egress of ${alias} failed: ${report.reason}`)
    }
    deps.egress(botId, report)
  }

  async function linkHostRipgrep(alias: string, signal?: AbortSignal): Promise<void> {
    const host = await deps.hostRipgrep()
    if (!isCanonicalPath(host)) throw new Error(`DSH's ripgrep path "${host}" is not canonical`)
    if (host === settings.guestRipgrep) return
    const link = shellQuote(host)
    const to = shellQuote(settings.guestRipgrep)
    const command = [
      `test -x ${to} || { echo "${settings.guestRipgrep} is missing in the VM" >&2; exit 3; }`,
      `[ "$(readlink -- ${link})" = ${to} ] && exit 0`,
      `sudo -n install -d -m 0755 -- "$(dirname -- ${link})" && sudo -n ln -sfn -- ${to} ${link}`,
    ].join("; ")
    const result = await deps.run("ssh", sshArgs(alias, command), { signal, timeoutMs: 30_000 })
    if (result.code !== 0) {
      throw new Error(
        `cannot link DSH's ripgrep ${host} to ${settings.guestRipgrep} in ${alias} (exit ${result.code}): ${result.stderr.trim()}`,
      )
    }
  }

  async function retire(backend: VmBackend, botId: string, signal?: AbortSignal): Promise<void> {
    const name = instanceOf(botId)
    const instance = await backend.instances.get(name, signal)
    if (instance !== undefined && !ours(instance, botId)) {
      deps.log(`not deleting ${name}: it was not created by this installation for bot ${botId}`)
    } else if (instance !== undefined) {
      deps.log(`deleting ${name}`)
      await backend.instances.remove(name, signal)
    }
    await forgetFiles(botId)
  }

  const graceOver = (mark: string) => {
    const since = Date.parse(mark)
    return !Number.isNaN(since) && deps.now() - since >= settings.orphanGraceMs
  }

  async function reconcileVolumes(
    backend: VmBackend,
    kept: ReadonlySet<string>,
    signal: AbortSignal | undefined,
    outcome: { marked: Set<string>; removed: Set<string> },
  ): Promise<void> {
    for (const listed of await backend.workspaces.list(settings.owner, signal)) {
      const botId = listed.botId
      if (botId === undefined || !BOT_ID.test(botId) || !oursVolume(listed, botId)) continue
      await serial.run(botId, async () => {
        const volume = await backend.workspaces.get(listed.name, signal)
        if (volume === undefined || !oursVolume(volume, botId)) return
        const mark = volume.orphanedSince
        if (kept.has(botId) || seen.has(botId)) {
          if (mark !== undefined)
            await backend.workspaces.markOrphaned(volume.name, undefined, signal)
          return
        }
        if (mark === undefined) {
          deps.log(`bot ${botId} no longer exists: marking ${volume.name} orphaned`)
          await markVolume(backend, botId, signal)
          outcome.marked.add(botId)
          return
        }
        if (!graceOver(mark) || volume.attached) return
        deps.log(`deleting ${volume.name}, orphaned since ${mark}`)
        await backend.workspaces.remove(volume.name, signal)
        outcome.removed.add(botId)
      })
    }
  }

  return {
    id: ENVIRONMENT_ID,
    workspace: settings.workspace,
    isolate: ISOLATED_SERVICES,
    toolExecutions: TOOL_EXECUTIONS,
    ensure(target, options = {}) {
      try {
        checkId(target.id)
      } catch (error) {
        return Promise.reject(error)
      }
      seen.add(target.id)
      busy.set(target.id, (busy.get(target.id) ?? 0) + 1)
      return serial
        .run(target.id, () => ensureOnce(target, options))
        .then(
          () => {
            if (seen.has(target.id)) healthy.add(target.id)
          },
          (error: unknown) => {
            healthy.delete(target.id)
            throw error
          },
        )
        .finally(() => {
          const left = (busy.get(target.id) ?? 1) - 1
          if (left > 0) {
            busy.set(target.id, left)
            return
          }
          busy.delete(target.id)
          if (!missed.delete(target.id) || !seen.has(target.id)) return
          if (!healthy.has(target.id) || !routes.standing(target.id)) askAgain(target.id)
        })
    },
    remove(botId) {
      try {
        checkId(botId)
      } catch (error) {
        return Promise.reject(error)
      }
      seen.delete(botId)
      healthy.delete(botId)
      forced.delete(botId)
      staleImages.delete(botId)
      leftovers.delete(botId)
      elsewhere.delete(botId)
      return serial.run(botId, async () => {
        const backend = await placement()
        await retire(backend, botId)
        await routes.release(botId, undefined)
        await markVolume(backend, botId)
      })
    },
    rows(bot) {
      return environmentRows({ ...settings, sshConfigDir: sshDir }, bot)
    },
    async openGuest(instance, signal) {
      const name = checkInstanceName(instance)
      const botId = name.slice(settings.instancePrefix.length)
      if (!name.startsWith(settings.instancePrefix) || !BOT_ID.test(botId)) {
        throw new Error(`"${name}" is not a bot VM`)
      }
      const backend = await deps.backend()
      const found = await backend.instances.get(name, signal)
      if (found === undefined || !ours(found, botId)) {
        throw new Error(`"${name}" is not a bot VM of this installation`)
      }
      if (found.status !== "running") throw new Error(`"${name}" is ${found.statusText}`)
      const refusal = await routes.refusal({ botId, name, backend }, signal)
      if (refusal !== undefined) throw new Error(refusal)
      return backend.guest.open(name, signal)
    },
    async capacity(botId, signal) {
      checkId(botId)
      const backend = await placement(signal)
      const name = instanceOf(botId)
      const [instance, volume] = await Promise.all([
        backend.instances.get(name, signal),
        backend.workspaces.get(volumeOf(botId), signal),
      ])
      if (instance !== undefined && !ours(instance, botId)) {
        throw new Error(
          `the VM "${name}" exists in ${backend.where} but was not created by this installation for bot ${botId}`,
        )
      }
      return backend.capacity(
        {
          instance: name,
          rootDiskGiB: settings.rootDiskGiB,
          workspaceBytes:
            volume === undefined
              ? undefined
              : ownedVolume(volume, (found) => oursVolume(found, botId)).sizeBytes,
        },
        signal,
      )
    },
    async inspect(botId, signal) {
      checkId(botId)
      const backend = await placement(signal)
      const instance = await backend.instances.get(instanceOf(botId), signal)
      if (instance === undefined) return undefined
      if (!ours(instance, botId)) {
        throw new Error(
          `the VM "${instance.name}" exists but was not created by this installation for bot ${botId}`,
        )
      }
      const volume = await backend.workspaces.get(volumeOf(botId), signal)
      if (volume === undefined || !oursVolume(volume, botId)) {
        throw new Error(`the workspace volume of the VM "${instance.name}" is missing`)
      }
      return specOf(
        instance,
        ownedVolume(volume, (found) => oursVolume(found, botId)),
      )
    },
    instanceOf,
    exitChanged(exitId) {
      for (const botId of [...seen]) {
        const route = deps.exits.records.route(botId)?.route
        if (route?.kind !== "exit" || route.exitId !== exitId) continue
        if (busy.has(botId)) missed.add(botId)
        else askAgain(botId)
      }
    },
    async checkRoutes() {
      const backend = await deps.backend()
      for (const botId of [...healthy]) {
        if (busy.has(botId)) continue
        const name = instanceOf(botId)
        let problem: string | undefined
        try {
          problem = await routes.wiringProblem({ botId, name, backend })
        } catch (error) {
          deps.log(`${name}: its NIC could not be checked: ${messageOf(error)}`)
        }
        if (problem === undefined || busy.has(botId)) continue
        deps.log(`${name}: ${problem}; asking bot-core to ensure it again`)
        askAgain(botId)
      }
    },
    rehome() {
      healthy.clear()
      for (const botId of [...seen]) askAgain(botId)
    },
    fault(botId, reason) {
      if (!seen.has(botId) || busy.has(botId)) return
      const last = faults.get(botId)
      if (last !== undefined && deps.now() - last < FAULT_INTERVAL_MS) return
      faults.set(botId, deps.now())
      deps.log(
        `a session of bot ${botId} could not use its VM (${reason}); asking bot-core to ensure it again`,
      )
      askAgain(botId)
    },
    upkeep: {
      notices: noticesOf,
      rebuild(botId) {
        checkId(botId)
        if (!seen.has(botId)) throw new Error(`bot "${botId}" has no VM here yet`)
        forced.add(botId)
        askAgain(botId)
      },
    },
    onChange(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    async poll(signal) {
      if (polling || healthy.size === 0 || listeners.size === 0) return
      polling = true
      try {
        const backend = await deps.backend()
        const running = new Set(
          (await backend.instances.list(settings.owner, signal))
            .filter((instance) => instance.status === "running")
            .map((instance) => instance.name),
        )
        for (const botId of [...healthy]) {
          if (busy.has(botId) || running.has(instanceOf(botId))) continue
          deps.log(`${instanceOf(botId)} is not running; asking bot-core to ensure it again`)
          askAgain(botId)
        }
      } finally {
        polling = false
      }
    },
    async reconcile(keep, signal) {
      const kept = new Set([...keep, ...seen])
      const outcome = { marked: new Set<string>(), removed: new Set<string>() }
      const backend = await placement(signal)
      for (const listed of await backend.instances.list(settings.owner, signal)) {
        const botId = listed.botId
        if (botId === undefined || !BOT_ID.test(botId) || !ours(listed, botId)) continue
        await serial.run(botId, async () => {
          const instance = await backend.instances.get(listed.name, signal)
          if (instance === undefined || !ours(instance, botId)) return
          const mark = instance.orphanedSince
          if (kept.has(botId) || seen.has(botId)) {
            if (mark !== undefined)
              await backend.instances.markOrphaned(instance.name, undefined, signal)
            return
          }
          if (mark === undefined) {
            deps.log(
              `bot ${botId} no longer exists: stopping ${instance.name} and marking it orphaned`,
            )
            if (instance.status !== "stopped") await backend.instances.stop(instance.name, signal)
            await backend.instances.markOrphaned(instance.name, nowText(), signal)
            outcome.marked.add(botId)
            return
          }
          if (!graceOver(mark)) return
          deps.log(`deleting ${instance.name}, orphaned since ${mark}`)
          await retire(backend, botId, signal)
          outcome.removed.add(botId)
        })
      }
      await reconcileVolumes(backend, kept, signal, outcome)
      return { marked: [...outcome.marked], removed: [...outcome.removed] }
    },
  }
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

function stateOf(value: unknown): BotState | undefined {
  if (typeof value !== "object" || value === null) return undefined
  const record = value as Record<string, unknown>
  if (record.version !== 1) return undefined
  const restore = typeof record.restore === "string" ? record.restore : undefined
  const place = typeof record.place === "string" ? record.place : undefined
  const left = record.leftover
  const leftover =
    typeof left === "object" &&
    left !== null &&
    typeof (left as Record<string, unknown>).path === "string" &&
    typeof (left as Record<string, unknown>).reason === "string"
      ? {
          path: (left as Record<string, string>).path as string,
          reason: (left as Record<string, string>).reason as string,
        }
      : undefined
  return {
    version: 1,
    ...(place === undefined ? {} : { place }),
    ...(restore === undefined ? {} : { restore }),
    ...(leftover === undefined ? {} : { leftover }),
  }
}

function fixText(fix: ProblemFix): string {
  switch (fix.kind) {
    case "command":
    case "text":
      return ` (${fix.text})`
    case "repair":
      return " (repair the VM host in the dsh-bots settings)"
    case "choose-host":
      return " (choose the VM host in the dsh-bots settings)"
  }
}

function specOf(
  instance: InstanceRecord,
  volume: { readonly sizeBytes: number },
): BotEnvironmentSpec {
  const whole = (value: number | undefined, what: string) => {
    if (value === undefined || !Number.isSafeInteger(value) || value < 1) {
      throw new Error(`cannot read the ${what} of the VM "${instance.name}"`)
    }
    return value
  }
  return {
    cpus: whole(instance.cpus, "CPU count"),
    memoryMiB: whole(instance.memoryMiB, "memory in MiB"),
    diskGiB: whole(wholeGiBOf(volume), "workspace volume size in GiB"),
  }
}
