import {
  type BotExitRecords,
  clearQuarantine,
  type ExitAddRequest,
  type ExitRecord,
  type ExitStateView,
  type ExitSupport,
  quarantineExit,
} from "@loutres/dsh-bot-core"
import type { VmBackend } from "../backend/contract"
import { listOf } from "../lists"
import type { SecretStore } from "../placement/secrets"
import { createSerializer } from "../serial"
import type { ExitGateway, ExitLink, ExitLinks, GatewayStatus } from "./contract"
import { createExitGateway } from "./gateway"
import type { ExitHost, ExitsHere, GatewayVm, GatewayWish } from "./host"
import type { GatewayWiring } from "./nics"
import { PrivateKey } from "./private-key"
import { linkBot, planExit } from "./registry"
import { type ExitEvent, type ExitState, initialExit, reduceExit, usable } from "./state"
import { parseTunnelConfig, type TunnelConfig } from "./tunnel-config"
import {
  combined,
  judgeExit,
  judgeGateway,
  judgeHost,
  judgeHostRules,
  MAX_HANDSHAKE_AGE_S,
  type Verdict,
} from "./verdict"

const COMMAND_MS = 60_000
const LOCK_MS = 15_000
const BOOT_MS = 180_000
const HANDSHAKE_MS = 30_000
const POLL_MS = 2_000
const HOST_CHECK_MS = 3_600_000
const LEAVE_MS = 45_000

export class ExitUnavailable extends Error {
  override readonly name = "ExitUnavailable"

  constructor(
    readonly kind: "down" | "quarantined",
    readonly reason: string,
  ) {
    super(
      kind === "down"
        ? `the VPN exit does not work now: ${reason}`
        : `the VPN exit is in quarantine: ${reason}`,
    )
  }
}

export interface ExitManagerSettings {
  readonly owner: string
  readonly image: string
}

export interface ExitManagerDeps {
  backend(): Promise<VmBackend>
  place(): Promise<string>
  readonly records: BotExitRecords
  secretOf(exitId: string): SecretStore
  publicKeyOf(key: PrivateKey): string
  newId(): string
  sleep(ms: number, signal?: AbortSignal): Promise<void>
  now(): number
  log(message: string): void
  readonly signal: AbortSignal
}

export interface LeftHost {
  readonly place: string
  readonly url: string
}

export interface ExitManager {
  support(): ExitSupport
  state(exitId: string): ExitStateView
  setupCommand(exitId: string): string | undefined
  add(request: ExitAddRequest): Promise<void>
  replaceKey(exitId: string, config: string): Promise<void>
  remove(exitId: string): Promise<void>
  clear(exitId: string): Promise<void>
  check(): Promise<void>
  reserve(exitId: string, botId: string, signal?: AbortSignal): Promise<void>
  open(exitId: string, signal?: AbortSignal): Promise<string>
  tidy(): Promise<void>
  heldExit(vm: string): Promise<string | null>
  forgetAbandoned(exitId: string): Promise<void>
  leave(from: LeftHost): Promise<void>
  rehome(): void
  subscribe(listener: () => void): () => void
  onStandingChange(listener: (exitId: string) => void): () => void
}

interface Applied {
  readonly rules: string
  readonly links: readonly ExitLink[]
  readonly wiring: GatewayWiring
}

interface Live {
  state: ExitState
  applied: Applied | undefined
  hostSeen: { readonly networks: string; readonly at: number } | undefined
  queued: Promise<void> | undefined
}

type Checked =
  | { readonly kind: "idle" }
  | { readonly kind: "checked"; readonly verdict: Verdict; readonly address: string | undefined }

const IDLE: Checked = { kind: "idle" }
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))
const reasonOf = (verdict: Exclude<Verdict, { kind: "pass" }>) => verdict.problems.join("; ")
const failed = (verdict: Verdict): Checked => ({ kind: "checked", verdict, address: undefined })

const sameLinks = (a: readonly ExitLink[], b: readonly ExitLink[]) => {
  const keys = (links: readonly ExitLink[]) =>
    links.map(({ slot, nicMac, botMac }) => `${slot} ${nicMac} ${botMac}`).sort()
  return keys(a).join() === keys(b).join()
}

const hasHandshake = (status: GatewayStatus) =>
  status.state === "open" &&
  status.handshakeAgeS !== null &&
  status.handshakeAgeS <= MAX_HANDSHAKE_AGE_S

const standingOf = (state: ExitState): "usable" | "quarantined" | "unusable" =>
  usable(state) ? "usable" : state.kind === "quarantined" ? "quarantined" : "unusable"

function viewOf(state: ExitState): ExitStateView {
  switch (state.kind) {
    case "absent":
    case "locked":
      return { kind: "absent" }
    case "starting":
      return { kind: "checking" }
    case "up":
      return { kind: "up", address: state.address, at: state.at }
    case "down":
    case "quarantined":
      return { kind: state.kind, reason: state.reason }
  }
}

async function unlessAborted<T>(work: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (signal === undefined) return work
  signal.throwIfAborted()
  return new Promise<T>((resolve, reject) => {
    const aborted = () => reject(signal.reason)
    signal.addEventListener("abort", aborted, { once: true })
    void work.then(resolve, reject).finally(() => signal.removeEventListener("abort", aborted))
  })
}

export function createExitManager(
  settings: ExitManagerSettings,
  deps: ExitManagerDeps,
): ExitManager {
  const { records } = deps
  const { owner } = settings
  const lives = new Map<string, Live>()
  const work = createSerializer()
  const listeners = new Set<() => void>()
  const standingListeners = new Set<(exitId: string) => void>()
  let uplink: string | undefined
  let leaving = false
  let support: ExitSupport = {
    kind: "unavailable",
    reason: "the VM host has not been read yet",
  }

  const within = (ms: number) => AbortSignal.any([deps.signal, AbortSignal.timeout(ms)])
  const onRecords = <T>(task: () => Promise<T>) => work.run("records", task)
  const onExit = <T>(exitId: string, task: () => Promise<T>) => work.run(`exit ${exitId}`, task)
  const tell = () => {
    for (const listener of [...listeners]) listener()
  }

  function requireRecord(exitId: string): ExitRecord {
    const record = records.exits().get(exitId)
    if (record === undefined) throw new Error(`there is no exit "${exitId}"`)
    return record
  }

  function liveOf(exitId: string): Live {
    const found = lives.get(exitId)
    if (found !== undefined) return found
    const made: Live = {
      state: initialExit(requireRecord(exitId)),
      applied: undefined,
      hostSeen: undefined,
      queued: undefined,
    }
    lives.set(exitId, made)
    return made
  }

  function dispatch(exitId: string, event: ExitEvent): void {
    const live = liveOf(exitId)
    const next = reduceExit(live.state, event)
    if (next === live.state) return
    live.state = next
    tell()
  }

  async function backendHere(): Promise<VmBackend> {
    if (leaving) throw new Error("the VM host is being changed")
    return deps.backend()
  }

  async function hostOf(): Promise<ExitHost> {
    const { exits, where } = await backendHere()
    if (exits === undefined) throw new Error(`${where} cannot have VPN exits`)
    return exits
  }

  const gatewayClient = (host: ExitHost, exitId: string): ExitGateway =>
    createExitGateway(host.runner(exitId), () => within(LOCK_MS))

  async function keyOf(exitId: string, record: ExitRecord): Promise<PrivateKey> {
    const text = await deps.secretOf(exitId).read()
    const key = text === undefined ? undefined : PrivateKey.parse(text)
    if (key === undefined || deps.publicKeyOf(key) !== record.publicKey) {
      throw new Error("its key in DSH's secret store is missing or is another one; replace the key")
    }
    return key
  }

  async function lockGateway(host: ExitHost, exitId: string): Promise<void> {
    const vm = await host.gateway(exitId, owner, within(COMMAND_MS))
    if (vm === undefined || vm.status !== "running") return
    const after = await gatewayClient(host, exitId).lock(within(LOCK_MS))
    if (after.state !== "locked") throw new Error(`the gateway was still ${after.state}`)
  }

  async function closeGateway(host: ExitHost, exitId: string): Promise<void> {
    try {
      await lockGateway(host, exitId)
    } catch (error) {
      deps.log(`could not lock the gateway of ${exitId} (${messageOf(error)}); stopping its VM`)
      await host.stopGateway(exitId, within(COMMAND_MS))
    }
  }

  async function quarantine(exitId: string, reason: string): Promise<void> {
    deps.log(`the exit ${exitId} is in quarantine: ${reason}`)
    liveOf(exitId).applied = undefined
    dispatch(exitId, { type: "leak", reason })
    const outcomes = await Promise.allSettled([
      records.changeExit(exitId, (record) => quarantineExit(record, { reason, at: deps.now() })),
      hostOf().then((host) => closeGateway(host, exitId)),
    ])
    for (const outcome of outcomes) if (outcome.status === "rejected") throw outcome.reason
  }

  async function wire(host: ExitHost, wish: GatewayWish, vm: GatewayVm): Promise<void> {
    const live = liveOf(wish.exitId)
    try {
      await host.wireGateway(wish, within(COMMAND_MS))
    } catch (error) {
      if (vm.status !== "running") throw error
      deps.log(
        `the gateway of ${wish.exitId} could not change its NICs while it runs (${messageOf(error)}); restarting it`,
      )
      live.applied = undefined
      await host.stopGateway(wish.exitId, within(COMMAND_MS))
      await host.wireGateway(wish, within(COMMAND_MS))
    }
    if (live.applied !== undefined) live.applied = { ...live.applied, wiring: wish }
  }

  async function answering(gateway: ExitGateway): Promise<GatewayStatus> {
    const deadline = deps.now() + BOOT_MS
    for (;;) {
      try {
        return await gateway.status(within(COMMAND_MS))
      } catch (error) {
        if (deps.now() >= deadline) throw error
        await deps.sleep(POLL_MS, deps.signal)
      }
    }
  }

  async function gatewayFor(host: ExitHost, wish: GatewayWish): Promise<GatewayVm | Verdict> {
    const { exitId } = wish
    const live = liveOf(exitId)
    const found = await host.gateway(exitId, owner, within(COMMAND_MS))
    if (found === undefined) {
      live.applied = undefined
      await host.createGateway({ ...wish, owner, image: settings.image }, within(BOOT_MS))
    } else {
      if (live.applied !== undefined) {
        const verdict = await host.verifyGateway(live.applied.wiring, within(COMMAND_MS))
        if (verdict.kind !== "pass") return verdict
      } else {
        await closeGateway(host, exitId)
      }
      if ((await host.verifyGateway(wish, within(COMMAND_MS))).kind !== "pass") {
        await wire(host, wish, found)
      }
    }
    const wired = await host.gateway(exitId, owner, within(COMMAND_MS))
    if (wired === undefined) throw new Error("the gateway's VM disappeared")
    if (wired.status !== "running") {
      live.applied = undefined
      await host.startGateway(exitId, within(COMMAND_MS))
      await answering(gatewayClient(host, exitId))
    }
    return wired
  }

  async function shaken(gateway: ExitGateway, status: GatewayStatus): Promise<GatewayStatus> {
    const deadline = deps.now() + HANDSHAKE_MS
    let latest = status
    while (!hasHandshake(latest) && deps.now() < deadline) {
      await deps.sleep(POLL_MS, deps.signal)
      latest = await gateway.status(within(COMMAND_MS))
    }
    return latest
  }

  const linksFor = (record: ExitRecord, vm: GatewayVm, here: ExitsHere): readonly ExitLink[] =>
    record.links.flatMap(({ botId, slot }) => {
      const botMac = here.macs.get(botId)
      if (botMac === undefined) return []
      const nicMac = vm.macs[`lan${slot}`]
      if (nicMac === undefined) throw new Error(`the gateway's NIC lan${slot} has no MAC address`)
      return [{ slot, nicMac, botMac }]
    })

  async function applied(
    host: ExitHost,
    exitId: string,
    record: ExitRecord,
    wish: GatewayWish,
    vm: GatewayVm,
    links: ExitLinks,
  ): Promise<GatewayStatus | Verdict> {
    const live = liveOf(exitId)
    const gateway = gatewayClient(host, exitId)
    const status = await gateway.status(within(COMMAND_MS))
    if (live.applied !== undefined && status.state === "locked") live.applied = undefined
    if (live.applied !== undefined) {
      const verdict = judgeGateway(status, { record, ...live.applied })
      if (verdict.kind === "leak") return verdict
      if (sameLinks(live.applied.links, links)) return status
      const next = await gateway.setLinks(links, within(COMMAND_MS))
      live.applied = { rules: next.rules, links, wiring: wish }
      return next
    }
    const wanMac = vm.macs.wan
    if (wanMac === undefined) throw new Error("the gateway's uplink has no MAC address")
    const tunnel: TunnelConfig = {
      privateKey: await keyOf(exitId, record),
      address: record.address,
      relay: record.relay,
    }
    const opened = await gateway.apply({ wanMac, tunnel, links }, within(COMMAND_MS))
    live.applied = { rules: opened.rules, links, wiring: wish }
    return shaken(gateway, opened)
  }

  async function hostVerdict(host: ExitHost, exitId: string, record: ExitRecord): Promise<Verdict> {
    const live = liveOf(exitId)
    const networks = record.links.map((link) => link.network).join()
    const seen = live.hostSeen
    if (seen?.networks === networks && deps.now() - seen.at < HOST_CHECK_MS) return { kind: "pass" }
    const question = await host.hostQuestion(record.links, within(COMMAND_MS))
    const verdict = judgeHost(
      await gatewayClient(host, exitId).probeHost(question, within(COMMAND_MS)),
    )
    if (verdict.kind === "pass") live.hostSeen = { networks, at: deps.now() }
    return verdict
  }

  async function drive(exitId: string, record: ExitRecord): Promise<Checked> {
    const host = await hostOf()
    const live = liveOf(exitId)
    const [project, here] = await Promise.all([
      host.project(within(COMMAND_MS)),
      host.present(owner, within(COMMAND_MS)),
    ])
    if (record.links.length === 0) {
      live.applied = undefined
      if (here.gateways.some((gateway) => gateway.exitId === exitId)) {
        await closeGateway(host, exitId)
        await host.removeGateway(exitId, owner, within(COMMAND_MS))
      }
      return IDLE
    }
    if (!record.links.some((link) => here.macs.has(link.botId))) {
      live.applied = undefined
      await closeGateway(host, exitId)
      return IDLE
    }
    if (live.state.kind !== "up") dispatch(exitId, { type: "start" })
    if (record.abandoned.length > 0) {
      live.applied = undefined
      await closeGateway(host, exitId)
      const urls = record.abandoned.map((gateway) => gateway.url).join(", ")
      return failed({
        kind: "outage",
        problems: [
          `its gateway on the earlier VM host (${urls}) could not be locked and may still use this key; stop it there first`,
        ],
      })
    }
    const rules = judgeHostRules(project.confirmed, record.links)
    if (rules.kind !== "pass") {
      live.applied = undefined
      await closeGateway(host, exitId)
      return failed(rules)
    }
    const wish = {
      exitId,
      publicKey: record.publicKey,
      uplink: project.uplink,
      links: record.links,
    }
    const vm = await gatewayFor(host, wish)
    if ("kind" in vm) return failed(vm)
    const [first, ...rest] = linksFor(record, vm, here)
    if (first === undefined) return IDLE
    const status = await applied(host, exitId, record, wish, vm, [first, ...rest])
    if ("kind" in status) return failed(status)
    if (live.applied === undefined) throw new Error("the gateway was not opened")
    const probe = await gatewayClient(host, exitId).probeExit(within(COMMAND_MS))
    const verdict = combined([
      await host.verifyGateway(wish, within(COMMAND_MS)),
      judgeGateway(status, { record, ...live.applied }),
      judgeExit(probe),
      await hostVerdict(host, exitId, record),
    ])
    return {
      kind: "checked",
      verdict,
      address: probe.kind === "answered" ? probe.ip : undefined,
    }
  }

  async function settle(exitId: string, record: ExitRecord, checked: Checked): Promise<void> {
    if (checked.kind === "idle") return dispatch(exitId, { type: "lock" })
    const { verdict, address } = checked
    const { attempt } = liveOf(exitId).state
    if (verdict.kind === "leak") return quarantine(exitId, reasonOf(verdict))
    if (verdict.kind === "outage" || address === undefined) {
      const reason = verdict.kind === "outage" ? reasonOf(verdict) : "it has no address"
      return dispatch(exitId, { type: "outage", attempt, reason })
    }
    const relay = `${record.relay.address}:${record.relay.port}`
    dispatch(exitId, { type: "passed", attempt, address, relay, at: deps.now() })
  }

  async function look(exitId: string): Promise<void> {
    const record = records.exits().get(exitId)
    if (record === undefined) {
      lives.delete(exitId)
      return
    }
    const live = liveOf(exitId)
    const before = standingOf(live.state)
    try {
      if (record.quarantine !== null) {
        live.applied = undefined
        await closeGateway(await hostOf(), exitId)
        return
      }
      if (live.state.kind === "quarantined") {
        await quarantine(exitId, live.state.reason)
        return
      }
      await settle(exitId, record, await drive(exitId, record))
    } catch (error) {
      const reason = messageOf(error)
      deps.log(`the exit ${exitId} could not be checked: ${reason}`)
      if (live.state.kind === "absent" || live.state.kind === "locked") {
        dispatch(exitId, { type: "start" })
      }
      dispatch(exitId, { type: "outage", attempt: live.state.attempt, reason })
    } finally {
      if (standingOf(live.state) !== before) {
        for (const listener of [...standingListeners]) listener(exitId)
      }
    }
  }

  function refresh(exitId: string): Promise<void> {
    const live = liveOf(exitId)
    live.queued ??= onExit(exitId, () => {
      live.queued = undefined
      return look(exitId)
    })
    return live.queued
  }

  async function sweep(host: ExitHost): Promise<ExitsHere> {
    const here = await host.present(owner, within(COMMAND_MS))
    const exits = records.exits()
    let changed = false
    for (const exitId of here.leaving) {
      if (exits.has(exitId)) continue
      await deps.secretOf(exitId).clear()
      await host.removeGateway(exitId, owner, within(COMMAND_MS))
      changed = true
    }
    for (const { exitId, publicKey } of here.gateways) {
      const record = exits.get(exitId)
      if (record === undefined || record.publicKey === publicKey) continue
      try {
        await keyOf(exitId, record)
        await host.tagGateway(exitId, record.publicKey, within(COMMAND_MS))
        changed = true
      } catch (error) {
        deps.log(`the gateway of ${exitId} has another key: ${messageOf(error)}`)
      }
    }
    return changed ? host.present(owner, within(COMMAND_MS)) : here
  }

  const presentFor = (here: ExitsHere) => ({
    ...here,
    exitNetworks: here.exitNetworks.filter((name) => !here.foreignNetworks.includes(name)),
  })

  async function readSupport(host: ExitHost, here: ExitsHere): Promise<void> {
    const project = await host.project(within(COMMAND_MS))
    const { images } = await backendHere()
    uplink = project.uplink
    const confirmed = listOf(project.confirmed)
    const taken = new Set([
      ...[...records.exits().values()].flatMap((exit) => exit.links.map((link) => link.network)),
      ...here.bots.flatMap((bot) => bot.networks),
      ...here.foreignNetworks,
    ])
    support = {
      kind: "ready",
      networks: {
        total: project.networks.length,
        free: project.networks.filter((name) => !taken.has(name)).length,
      },
      unconfirmed: project.networks.filter((name) => !confirmed.includes(name)),
      imageMissing: (await images.target(settings.image, within(COMMAND_MS))) === undefined,
    }
  }

  async function dropLinks(here: Pick<ExitsHere, "bots">): Promise<readonly string[]> {
    const changed: string[] = []
    for (const [exitId, record] of records.exits()) {
      const kept = record.links.filter(({ botId, network }) => {
        const route = records.route(botId)?.route
        return (
          (route?.kind === "exit" && route.exitId === exitId) ||
          here.bots.some((bot) => bot.botId === botId && bot.networks.includes(network))
        )
      })
      if (kept.length === record.links.length) continue
      await records.changeExit(exitId, (current) => ({ ...current, links: kept }))
      changed.push(exitId)
    }
    return changed
  }

  async function forgetPlacesWeAreAt(): Promise<void> {
    const here = await deps.place()
    for (const [exitId, { abandoned }] of records.exits()) {
      if (!abandoned.some((gateway) => gateway.place === here)) continue
      await records.changeExit(exitId, (record) => ({
        ...record,
        abandoned: record.abandoned.filter((gateway) => gateway.place !== here),
      }))
    }
  }

  async function lockOnLeaving(exitId: string, from: LeftHost): Promise<void> {
    try {
      const { exits: host } = await deps.backend()
      if (host === undefined) return
      await onExit(exitId, async () => {
        const live = liveOf(exitId)
        live.applied = undefined
        dispatch(exitId, { type: "lock" })
        await closeGateway(host, exitId)
      })
    } catch (error) {
      throw new Error(`could not lock the gateway of ${exitId} on ${from.url}: ${messageOf(error)}`)
    }
  }

  async function leave(from: LeftHost): Promise<void> {
    leaving = true
    const inUse = [...records.exits()].filter(([, record]) => record.links.length > 0)
    await Promise.all(
      inUse.map(async ([exitId]) => {
        try {
          await unlessAborted(lockOnLeaving(exitId, from), within(LEAVE_MS))
        } catch (error) {
          deps.log(messageOf(error))
          await records.changeExit(exitId, (record) => ({
            ...record,
            abandoned: [
              ...record.abandoned.filter((gateway) => gateway.place !== from.place),
              { ...from, at: deps.now() },
            ],
          }))
        }
      }),
    )
    tell()
  }

  const inBackground = (what: string, task: Promise<unknown>) => {
    task.catch((error: unknown) => {
      if (!deps.signal.aborted) deps.log(`${what} failed: ${messageOf(error)}`)
    })
  }

  async function tidy(): Promise<void> {
    const { exits: host } = await backendHere()
    await onRecords(async () => {
      if (host === undefined) {
        await dropLinks({ bots: [] })
        return
      }
      for (const exitId of await dropLinks(await sweep(host))) await refresh(exitId)
    })
  }

  async function check(): Promise<void> {
    try {
      const { exits: host } = await backendHere()
      if (host === undefined) {
        support = { kind: "unsupported" }
        return
      }
      await onRecords(async () => {
        await forgetPlacesWeAreAt()
        const here = await sweep(host)
        for (const exitId of await dropLinks(here)) await refresh(exitId)
        await readSupport(host, here)
      })
    } catch (error) {
      support = { kind: "unavailable", reason: messageOf(error) }
    } finally {
      tell()
    }
    await Promise.all([...records.exits().keys()].map(refresh))
  }

  return {
    support: () => support,
    state: (exitId) => viewOf(liveOf(exitId).state),
    setupCommand(exitId) {
      const relay = records.exits().get(exitId)?.relay
      return uplink === undefined || relay === undefined
        ? undefined
        : `infra/incus/exit-host.sh relay-acl ${exitId} "$(incus network get ${uplink} ipv4.address | cut -d/ -f1)" ${relay.address}:${relay.port}`
    },

    async add({ label, config }) {
      const tunnel = parseTunnelConfig(config)
      const publicKey = deps.publicKeyOf(tunnel.privateKey)
      await onRecords(async () => {
        const present = presentFor(await sweep(await hostOf()))
        const exits = records.exits()
        let id = deps.newId()
        while (exits.has(id)) id = deps.newId()
        const now = deps.now()
        const plan = planExit({ id, label, config: tunnel, publicKey, exits, present, now })
        if (!plan.ok) throw new Error(plan.reason)
        const secret = deps.secretOf(id)
        await tunnel.privateKey.use((text) => secret.write(text))
        try {
          await records.addExit(id, plan.record)
        } catch (error) {
          await secret.clear()
          throw error
        }
      })
      inBackground("reading the exits", check())
    },

    async replaceKey(exitId, config) {
      const tunnel = parseTunnelConfig(config)
      const publicKey = deps.publicKeyOf(tunnel.privateKey)
      await onRecords(async () => {
        requireRecord(exitId)
        const others = [...records.exits()].filter(([id]) => id !== exitId)
        if (others.some(([, other]) => other.publicKey === publicKey)) {
          throw new Error("another exit has this WireGuard key, and one key cannot be used twice")
        }
        const host = await hostOf()
        await onExit(exitId, async () => {
          const live = liveOf(exitId)
          live.applied = undefined
          live.hostSeen = undefined
          await lockGateway(host, exitId)
          dispatch(exitId, { type: "lock" })
          await tunnel.privateKey.use((text) => deps.secretOf(exitId).write(text))
          await records.changeExit(exitId, (record) => ({
            ...record,
            publicKey,
            address: tunnel.address,
            relay: tunnel.relay,
          }))
          if ((await host.gateway(exitId, owner, within(COMMAND_MS))) !== undefined) {
            await host.tagGateway(exitId, publicKey, within(COMMAND_MS))
          }
        })
      })
      for (const listener of [...standingListeners]) listener(exitId)
      inBackground(`opening ${exitId}`, refresh(exitId))
    },

    async remove(exitId) {
      requireRecord(exitId)
      await tidy()
      await onRecords(async () => {
        const { exits: host } = await backendHere()
        const { publicKey } = requireRecord(exitId)
        await host?.leaveGateway(exitId, owner, within(COMMAND_MS))
        try {
          await records.removeExit(exitId)
        } catch (error) {
          if ((await host?.gateway(exitId, owner, within(COMMAND_MS))) !== undefined) {
            await host?.tagGateway(exitId, publicKey, within(COMMAND_MS))
          }
          throw error
        }
        await onExit(exitId, async () => {
          lives.delete(exitId)
          await deps.secretOf(exitId).clear()
          await host?.removeGateway(exitId, owner, within(COMMAND_MS))
        })
      })
      tell()
    },

    async clear(exitId) {
      await records.changeExit(exitId, clearQuarantine)
      dispatch(exitId, { type: "cleared" })
      for (const listener of [...standingListeners]) listener(exitId)
      inBackground(`opening ${exitId}`, refresh(exitId))
    },

    check,
    tidy,

    reserve: (exitId, botId, signal) =>
      unlessAborted(
        onRecords(async () => {
          const host = await hostOf()
          const here = await sweep(host)
          const exits = records.exits()
          const plan = linkBot({ exits, exitId, botId, present: presentFor(here) })
          if (!plan.ok) throw new Error(plan.reason)
          const network = plan.record.links.find((link) => link.botId === botId)?.network ?? ""
          if (!presentFor(here).exitNetworks.includes(network)) {
            throw new Error(
              `the network ${network} of bot ${botId} is not one this VM host keeps for exits, or another VM uses it`,
            )
          }
          if (plan.record !== exits.get(exitId)) {
            await records.changeExit(exitId, (current) => ({
              ...current,
              links: plan.record.links,
            }))
          }
        }),
        signal,
      ),

    async open(exitId, signal) {
      requireRecord(exitId)
      await unlessAborted(refresh(exitId), signal)
      const { state } = liveOf(exitId)
      if (state.kind === "up") return state.address
      if (state.kind === "quarantined") throw new ExitUnavailable("quarantined", state.reason)
      throw new ExitUnavailable("down", state.kind === "down" ? state.reason : "no bot may use it")
    },

    async heldExit(vm) {
      const { exits: host } = await backendHere()
      const facts = await host?.facts(vm, within(COMMAND_MS))
      return facts?.exitId ?? null
    },

    async forgetAbandoned(exitId) {
      await records.changeExit(exitId, (record) => ({ ...record, abandoned: [] }))
      tell()
      inBackground(`opening ${exitId}`, refresh(exitId))
    },

    leave,

    rehome() {
      leaving = false
      lives.clear()
      support = { kind: "unavailable", reason: "the VM host has not been read yet" }
      inBackground("reading the exits", check())
    },

    subscribe(listener) {
      const entry = () => listener()
      listeners.add(entry)
      return () => {
        listeners.delete(entry)
      }
    },

    onStandingChange(listener) {
      const entry = (exitId: string) => listener(exitId)
      standingListeners.add(entry)
      return () => {
        standingListeners.delete(entry)
      }
    },
  }
}
