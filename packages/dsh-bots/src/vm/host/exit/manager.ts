import {
  type BotEnvironmentPhones,
  type BotExitRecords,
  clearQuarantine,
  dropRotation,
  type ExitAddRequest,
  type ExitImageState,
  type ExitLinkRecord,
  type ExitRecord,
  type ExitStateView,
  type ExitSupport,
  failRotation,
  finishRotation,
  forgetRetired,
  type KeyRotation,
  type PhoneLinkRecord,
  quarantineExit,
  retryRotation,
  startRotation,
} from "@loutres/dsh-bot-core"
import type { VmBackend } from "../backend/contract"
import { listOf } from "../lists"
import type { SecretStore } from "../placement/secrets"
import { createSerializer } from "../serial"
import { MAX_LINKS } from "./addressing"
import type { ExitGateway, ExitLink, ExitLinks, GatewayStatus } from "./contract"
import { createExitGateway, GatewayError } from "./gateway"
import type { ExitHost, ExitsHere, GatewayVm, GatewayWish } from "./host"
import { allLinks, linksOf, phonesOf, withPhones } from "./links"
import type { GatewayWiring } from "./nics"
import { holderOf, phoneAddress, phoneNetworkOf, planPhone, servedPhones } from "./phones"
import { PrivateKey } from "./private-key"
import { linkBot, planExit, usesKey } from "./registry"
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
const START_MS = 300_000
const START_PER_LINK_MS = 15_000
const HANDSHAKE_MS = 30_000
const POLL_MS = 2_000
const HOST_CHECK_MS = 3_600_000
const LEAVE_MS = 45_000
const IMAGE_MS = 3_600_000
const ATTACH_MS = 300_000
const PHONE_RETRY_MS = 300_000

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

export interface ExitImage {
  state(signal?: AbortSignal): Promise<ExitImageState>
  ready(signal?: AbortSignal): Promise<void>
}

export interface ExitManagerDeps {
  backend(): Promise<VmBackend>
  place(): Promise<string>
  readonly records: BotExitRecords
  secretOf(exitId: string, publicKey: string): SecretStore
  readonly image: ExitImage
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
  readonly phones: BotEnvironmentPhones
  support(): ExitSupport
  state(exitId: string): ExitStateView
  setupCommand(exitId: string): string | undefined
  add(request: ExitAddRequest): Promise<void>
  replaceKey(exitId: string, config: string): Promise<void>
  remove(exitId: string): Promise<void>
  clear(exitId: string): Promise<void>
  check(): Promise<void>
  watch(): Promise<void>
  reserve(exitId: string, botId: string, signal?: AbortSignal): Promise<void>
  open(exitId: string, signal?: AbortSignal): Promise<string>
  tidy(): Promise<void>
  heldExit(vm: string): Promise<string | null>
  forgetAbandoned(exitId: string): Promise<void>
  retryKey(exitId: string): Promise<void>
  cancelKey(exitId: string): Promise<void>
  forgetRetired(exitId: string, publicKey: string): Promise<void>
  rebuildGateway(exitId: string): Promise<void>
  leave(from: LeftHost): Promise<void>
  rehome(): void
  subscribe(listener: () => void): () => void
  onStandingChange(listener: (exitId: string) => void): () => void
}

class GatewayStarting extends Error {
  override readonly name = "GatewayStarting"

  constructor(exitId: string, reason: string) {
    super(`the gateway of ${exitId} is still starting: ${reason}`)
  }
}

interface Applied {
  readonly rules: string
  readonly links: readonly ExitLink[]
  readonly wiring: GatewayWiring
}

interface PhoneCheck {
  readonly network: string
  readonly slot: number
  readonly at: number
}

interface PhoneFault extends PhoneCheck {
  readonly reason: string
}

interface Live {
  state: ExitState
  applied: Applied | undefined
  startingUntil: number | undefined
  phoneProblems: ReadonlyMap<string, string>
  readonly phoneFaults: Map<string, PhoneFault>
  readonly phoneChecks: Map<string, PhoneCheck>
  hostSeen: { readonly networks: string; readonly at: number } | undefined
  queued: Promise<void> | undefined
  looking: boolean
  trying: number | undefined
}

type Checked =
  | { readonly kind: "idle" }
  | { readonly kind: "checked"; readonly verdict: Verdict; readonly address: string | undefined }

const IDLE: Checked = { kind: "idle" }
const checking = ({ rotation }: ExitRecord): boolean => rotation?.failure === null
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))
const reasonOf = (verdict: Exclude<Verdict, { kind: "pass" }>) => verdict.problems.join("; ")
const failed = (verdict: Verdict): Checked => ({ kind: "checked", verdict, address: undefined })

const sameLinks = (a: readonly ExitLink[], b: readonly ExitLink[]) => {
  const keys = (links: readonly ExitLink[]) =>
    links.map(({ slot, nicMac, botMac }) => `${slot} ${nicMac} ${botMac}`).sort()
  return keys(a).join() === keys(b).join()
}

const stayingLinks = ({ links, wiring }: Applied, wish: GatewayWiring): readonly ExitLink[] => {
  const keyOf = ({ botId, network, slot }: ExitLinkRecord) => `${slot} ${network} ${botId}`
  const wished = new Set(wish.links.map(keyOf))
  const staying = new Set(
    wiring.links.filter((link) => wished.has(keyOf(link))).map((link) => link.slot),
  )
  return links.filter((link) => staying.has(link.slot))
}

const startLimitOf = ({ links }: GatewayWiring) => START_MS + links.length * START_PER_LINK_MS

const isUnreachable = (error: unknown) =>
  error instanceof GatewayError && error.code === "unreachable"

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
  const cleaned = new Set<string>()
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

  const tellStanding = (exitId: string) => {
    for (const listener of [...standingListeners]) listener(exitId)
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
      startingUntil: undefined,
      phoneProblems: new Map(),
      phoneFaults: new Map(),
      phoneChecks: new Map(),
      hostSeen: undefined,
      queued: undefined,
      looking: false,
      trying: undefined,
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
    const text = await deps.secretOf(exitId, record.publicKey).read()
    const key = text === undefined ? undefined : PrivateKey.parse(text)
    if (key === undefined || deps.publicKeyOf(key) !== record.publicKey) {
      throw new Error("its key in DSH's secret store is missing or is another one; replace the key")
    }
    return key
  }

  async function dropKey(exitId: string, publicKey: string): Promise<void> {
    const record = records.exits().get(exitId)
    if (record !== undefined && usesKey(record, publicKey)) return
    await deps.secretOf(exitId, publicKey).clear()
  }

  async function refuseSameKey(
    exitId: string,
    record: ExitRecord,
    next: Pick<KeyRotation, "publicKey" | "address" | "relay">,
  ): Promise<void> {
    const others = [...records.exits()].filter(([id]) => id !== exitId)
    if (others.some(([, other]) => usesKey(other, next.publicKey))) {
      throw new Error("another exit has this WireGuard key, and one key cannot be used twice")
    }
    const same =
      record.publicKey === next.publicKey &&
      record.address === next.address &&
      record.relay.address === next.relay.address &&
      record.relay.port === next.relay.port &&
      record.relay.publicKey === next.relay.publicKey
    if (!same) return
    const stored = await keyOf(exitId, record).catch(() => undefined)
    if (stored !== undefined) throw new Error("the exit already uses this configuration")
  }

  async function dropRetiredKeys(): Promise<void> {
    for (const [exitId, { retired = [] }] of records.exits()) {
      for (const { publicKey } of retired) {
        const slot = `${exitId} ${publicKey}`
        if (cleaned.has(slot)) continue
        await dropKey(exitId, publicKey)
        cleaned.add(slot)
      }
    }
  }

  function isStarting(exitId: string): boolean {
    const { startingUntil } = liveOf(exitId)
    return startingUntil !== undefined && deps.now() < startingUntil
  }

  async function startGateway(host: ExitHost, wish: GatewayWish): Promise<void> {
    liveOf(wish.exitId).startingUntil = deps.now() + startLimitOf(wish)
    await host.startGateway(wish.exitId, within(COMMAND_MS))
  }

  async function stopGateway(host: ExitHost, exitId: string): Promise<void> {
    await host.stopGateway(exitId, within(COMMAND_MS))
    liveOf(exitId).startingUntil = undefined
  }

  async function lockGateway(host: ExitHost, exitId: string): Promise<void> {
    const vm = await host.gateway(exitId, owner, within(COMMAND_MS))
    if (vm === undefined || vm.status !== "running") {
      liveOf(exitId).startingUntil = undefined
      return
    }
    const after = await gatewayClient(host, exitId).lock(within(LOCK_MS))
    liveOf(exitId).startingUntil = undefined
    if (after.state !== "locked") throw new Error(`the gateway was still ${after.state}`)
  }

  async function closeGateway(host: ExitHost, exitId: string): Promise<void> {
    try {
      await lockGateway(host, exitId)
    } catch (error) {
      if (isStarting(exitId) && isUnreachable(error)) {
        deps.log(`the gateway of ${exitId} is still starting, and it starts locked`)
        return
      }
      deps.log(`could not lock the gateway of ${exitId} (${messageOf(error)}); stopping its VM`)
      await stopGateway(host, exitId)
    }
  }

  async function quarantine(exitId: string, reason: string): Promise<void> {
    deps.log(`the exit ${exitId} is in quarantine: ${reason}`)
    const live = liveOf(exitId)
    live.applied = undefined
    dispatch(exitId, { type: "leak", reason })
    const stop = (record: ExitRecord) => {
      const tried = checking(record) && record.rotation?.at === live.trying
      const failed = tried ? failRotation(record, reason) : record
      return quarantineExit(failed, { reason, at: deps.now() })
    }
    const outcomes = await Promise.allSettled([
      records.changeExit(exitId, stop),
      hostOf().then((host) => closeGateway(host, exitId)),
    ])
    for (const outcome of outcomes) if (outcome.status === "rejected") throw outcome.reason
  }

  async function release(host: ExitHost, record: ExitRecord, wish: GatewayWish): Promise<Verdict> {
    const { exitId } = wish
    const live = liveOf(exitId)
    const before = live.applied
    if (before === undefined) return { kind: "pass" }
    const staying = stayingLinks(before, wish)
    if (staying.length === before.links.length) return { kind: "pass" }
    const gateway = gatewayClient(host, exitId)
    const status = await gateway.status(within(COMMAND_MS))
    if (status.state === "locked") {
      live.applied = undefined
      return { kind: "pass" }
    }
    const verdict = judgeGateway(status, { record, ...before })
    if (verdict.kind === "leak") return verdict
    const [first, ...rest] = staying
    if (first === undefined) {
      live.applied = undefined
      await closeGateway(host, exitId)
      return { kind: "pass" }
    }
    const next = await gateway.setLinks([first, ...rest], within(COMMAND_MS))
    live.applied = { ...before, rules: next.rules, links: staying }
    return { kind: "pass" }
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
      await stopGateway(host, wish.exitId)
      await host.wireGateway(wish, within(COMMAND_MS))
    }
    if (live.applied !== undefined) live.applied = { ...live.applied, wiring: wish }
  }

  async function answering(host: ExitHost, exitId: string): Promise<GatewayStatus> {
    const gateway = gatewayClient(host, exitId)
    const deadline = deps.now() + BOOT_MS
    for (;;) {
      try {
        const status = await gateway.status(within(COMMAND_MS))
        liveOf(exitId).startingUntil = undefined
        return status
      } catch (error) {
        if (!isStarting(exitId)) throw error
        if (deps.now() >= deadline) throw new GatewayStarting(exitId, messageOf(error))
        await deps.sleep(POLL_MS, deps.signal)
      }
    }
  }

  async function closeFound(host: ExitHost, exitId: string, vm: GatewayVm): Promise<void> {
    if (vm.status === "running" && isStarting(exitId)) {
      const { state } = await answering(host, exitId)
      if (state === "locked") return
    }
    await closeGateway(host, exitId)
  }

  async function gatewayFor(
    host: ExitHost,
    record: ExitRecord,
    wish: GatewayWish,
  ): Promise<GatewayVm | Verdict> {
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
        await closeFound(host, exitId, found)
      }
      if ((await host.verifyGateway(wish, within(COMMAND_MS))).kind !== "pass") {
        if (found.status === "running") {
          const verdict = await release(host, record, wish)
          if (verdict.kind !== "pass") return verdict
        }
        await wire(host, wish, found)
      }
    }
    const wired = await host.gateway(exitId, owner, within(COMMAND_MS))
    if (wired === undefined) throw new Error("the gateway's VM disappeared")
    if (wired.status !== "running") {
      live.applied = undefined
      await startGateway(host, wish)
      await answering(host, exitId)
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
    [
      ...record.links.map(({ botId, slot }) => ({ slot, botMac: here.macs.get(botId) })),
      ...phonesOf(record).map(({ slot, mac }) => ({ slot, botMac: mac })),
    ].flatMap(({ slot, botMac }) => {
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

  function showPhoneProblems(live: Live, problems: ReadonlyMap<string, string>): void {
    const before = JSON.stringify([...live.phoneProblems])
    live.phoneProblems = problems
    if (JSON.stringify([...problems]) !== before) tell()
  }

  const since = (at: number, ms: number) => deps.now() - at < ms

  function isChecked(live: Live, { phoneId, network, slot }: PhoneLinkRecord): boolean {
    const check = live.phoneChecks.get(phoneId)
    return check?.network === network && check.slot === slot
  }

  function faultOf(live: Live, phoneId: string, network: string): PhoneFault | undefined {
    const fault = live.phoneFaults.get(phoneId)
    return fault?.network === network && since(fault.at, PHONE_RETRY_MS) ? fault : undefined
  }

  function setAside(live: Live, { phoneId, network, slot }: PhoneLinkRecord, reason: string): void {
    deps.log(`phone ${phoneId} is taken off its exit: ${reason}`)
    live.phoneChecks.delete(phoneId)
    live.phoneFaults.set(phoneId, { network, slot, at: deps.now(), reason })
    tell()
  }

  async function phoneQuestion(host: ExitHost, live: Live, phone: PhoneLinkRecord) {
    try {
      return await host.hostQuestion([phone], within(COMMAND_MS))
    } catch (error) {
      setAside(live, phone, `its network could not be read: ${messageOf(error)}`)
      return undefined
    }
  }

  async function readyPhones(
    host: ExitHost,
    live: Live,
    phones: readonly PhoneLinkRecord[],
  ): Promise<readonly PhoneLinkRecord[]> {
    const ready: PhoneLinkRecord[] = []
    for (const phone of phones) {
      if (faultOf(live, phone.phoneId, phone.network) !== undefined) continue
      const known = isChecked(live, phone) || (await phoneQuestion(host, live, phone)) !== undefined
      if (known) ready.push(phone)
    }
    return ready
  }

  async function phonesPass(
    host: ExitHost,
    exitId: string,
    phones: readonly PhoneLinkRecord[],
  ): Promise<boolean> {
    const live = liveOf(exitId)
    let passed = true
    for (const phone of phones) {
      const check = live.phoneChecks.get(phone.phoneId)
      if (isChecked(live, phone) && check !== undefined && since(check.at, HOST_CHECK_MS)) continue
      const question = await phoneQuestion(host, live, phone)
      const verdict =
        question === undefined
          ? undefined
          : judgeHost(await gatewayClient(host, exitId).probeHost(question, within(COMMAND_MS)))
      if (verdict?.kind === "pass") {
        const { network, slot } = phone
        live.phoneChecks.set(phone.phoneId, { network, slot, at: deps.now() })
        continue
      }
      if (verdict !== undefined) setAside(live, phone, `on ${phone.network}, ${reasonOf(verdict)}`)
      passed = false
    }
    return passed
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
      await keepClosed(host, exitId, record)
      return IDLE
    }
    if (live.state.kind !== "up") dispatch(exitId, { type: "start" })
    if (record.abandoned.length > 0) {
      live.applied = undefined
      await keepClosed(host, exitId, record)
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
      await keepClosed(host, exitId, record)
      return failed(rules)
    }
    const { record: grounded, problems } = servedPhones(
      record,
      exitId,
      { project, here },
      records.exits(),
    )
    showPhoneProblems(live, problems)
    const served = withPhones(grounded, await readyPhones(host, live, phonesOf(grounded)))
    const wish = {
      exitId,
      publicKey: record.publicKey,
      uplink: project.uplink,
      links: allLinks(served),
    }
    const vm = await gatewayFor(host, record, wish)
    if ("kind" in vm) return failed(vm)
    const [first, ...rest] = linksFor(served, vm, here)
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
    if (verdict.kind === "pass" && !(await phonesPass(host, exitId, phonesOf(served)))) {
      return drive(exitId, record)
    }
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

  async function finish(exitId: string): Promise<ExitRecord> {
    const before = requireRecord(exitId)
    const after = await records.changeExit(exitId, (record) => finishRotation(record, deps.now()))
    if (after.publicKey === before.publicKey) return after
    deps.log(`the exit ${exitId} has a new key`)
    await dropKey(exitId, before.publicKey)
    cleaned.add(`${exitId} ${before.publicKey}`)
    const host = await hostOf()
    if ((await host.gateway(exitId, owner, within(COMMAND_MS))) !== undefined) {
      await host.tagGateway(exitId, after.publicKey, within(COMMAND_MS))
    }
    return after
  }

  async function tryKey(exitId: string, candidate: ExitRecord): Promise<Checked> {
    try {
      return await drive(exitId, candidate)
    } catch (error) {
      if (deps.signal.aborted || error instanceof GatewayStarting) throw error
      return failed({ kind: "outage", problems: [messageOf(error)] })
    }
  }

  async function rotate(exitId: string, record: ExitRecord): Promise<void> {
    await (await hostOf()).project(within(COMMAND_MS))
    const live = liveOf(exitId)
    live.applied = undefined
    live.trying = record.rotation?.at
    dispatch(exitId, { type: "start" })
    const candidate = dropRotation(finishRotation(record, deps.now()))
    const checked = await tryKey(exitId, candidate)
    live.applied = checked.kind === "checked" ? live.applied : undefined
    const passed = checked.kind === "idle" || checked.verdict.kind === "pass"
    if (passed) {
      try {
        await finish(exitId)
      } catch (error) {
        live.applied = undefined
        throw error
      }
      await settle(exitId, candidate, checked)
      return
    }
    live.applied = undefined
    const { verdict } = checked
    const reason = verdict.kind === "pass" ? "it has no address" : reasonOf(verdict)
    deps.log(`the new key of the exit ${exitId} does not work: ${reason}`)
    if (verdict.kind === "leak") return quarantine(exitId, reason)
    const back = await records.changeExit(exitId, (current) => failRotation(current, reason))
    await settle(exitId, back, await drive(exitId, back))
  }

  async function keepClosed(host: ExitHost, exitId: string, record: ExitRecord): Promise<void> {
    await closeGateway(host, exitId)
    const { gateways } = await host.present(owner, within(COMMAND_MS))
    const gateway = gateways.find((candidate) => candidate.exitId === exitId)
    if (gateway === undefined) return
    if (record.links.length === 0) {
      await host.removeGateway(exitId, owner, within(COMMAND_MS))
      return
    }
    if (isStarting(exitId)) return
    const own = new Set<string | undefined>(allLinks(record).map((link) => link.network))
    if (gateway.networks.every((network) => own.has(network))) return
    const vm = await host.gateway(exitId, owner, within(COMMAND_MS))
    if (vm === undefined) return
    const { uplink: wan } = await host.project(within(COMMAND_MS))
    await wire(host, { exitId, publicKey: record.publicKey, uplink: wan, links: record.links }, vm)
    await closeGateway(host, exitId)
  }

  async function gatewayImage(exitId: string): Promise<Error | undefined> {
    const record = records.exits().get(exitId)
    if (record === undefined || record.quarantine !== null || record.links.length === 0) {
      return undefined
    }
    try {
      const host = await hostOf()
      if ((await host.gateway(exitId, owner, within(COMMAND_MS))) !== undefined) return undefined
      const before = standingOf(liveOf(exitId).state)
      if (before !== "quarantined") dispatch(exitId, { type: "start" })
      if (before === "usable") tellStanding(exitId)
      await deps.image.ready(within(IMAGE_MS))
      return undefined
    } catch (error) {
      return error instanceof Error ? error : new Error(String(error))
    }
  }

  async function look(exitId: string, imageProblem: Error | undefined): Promise<void> {
    const record = records.exits().get(exitId)
    if (record === undefined) {
      lives.delete(exitId)
      return
    }
    const live = liveOf(exitId)
    const before = standingOf(live.state)
    let rotated = false
    try {
      if (record.quarantine !== null) {
        live.applied = undefined
        if (checking(record)) await finish(exitId)
        await keepClosed(await hostOf(), exitId, requireRecord(exitId))
        return
      }
      if (live.state.kind === "quarantined") {
        await quarantine(exitId, live.state.reason)
        return
      }
      if (imageProblem !== undefined) throw imageProblem
      if (checking(record)) {
        await rotate(exitId, record)
        rotated = usable(live.state)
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
      if (rotated || standingOf(live.state) !== before) {
        tellStanding(exitId)
      }
    }
  }

  function refresh(exitId: string): Promise<void> {
    const live = liveOf(exitId)
    live.queued ??= gatewayImage(exitId).then((problem) =>
      onExit(exitId, async () => {
        live.queued = undefined
        live.looking = true
        try {
          await look(exitId, problem)
        } finally {
          live.looking = false
        }
      }),
    )
    return live.queued
  }

  async function sweep(host: ExitHost): Promise<ExitsHere> {
    const here = await host.present(owner, within(COMMAND_MS))
    const exits = records.exits()
    let changed = false
    for (const exitId of here.leaving) {
      if (exits.has(exitId)) continue
      const tagged = here.gateways.find((gateway) => gateway.exitId === exitId)?.publicKey
      if (tagged !== undefined) await dropKey(exitId, tagged)
      await host.removeGateway(exitId, owner, within(COMMAND_MS))
      changed = true
    }
    for (const { exitId, publicKey } of here.gateways) {
      const record = exits.get(exitId)
      if (record === undefined || record.publicKey === publicKey || checking(record)) continue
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
    uplink = project.uplink
    const confirmed = listOf(project.confirmed)
    const taken = new Set([
      ...linksOf(records.exits()).map((link) => link.network),
      ...project.phoneNetworks,
      ...here.bots.flatMap((bot) => bot.networks),
      ...here.foreignNetworks,
    ])
    support = {
      kind: "ready",
      networks: {
        total: project.networks.length,
        free: project.networks.filter((name) => confirmed.includes(name) && !taken.has(name))
          .length,
      },
      unconfirmed: [...new Set([...project.networks, ...project.phoneNetworks])].filter(
        (name) => !confirmed.includes(name),
      ),
      image: await deps.image.state(within(COMMAND_MS)),
      botsPerExit: MAX_LINKS,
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
      const phones = phonesOf(record).filter(({ botId }) => {
        const route = records.route(botId)?.route
        return (
          kept.some((link) => link.botId === botId) &&
          route?.kind === "exit" &&
          route.exitId === exitId
        )
      })
      if (kept.length === record.links.length && phones.length === phonesOf(record).length) continue
      await records.changeExit(exitId, (current) => withPhones({ ...current, links: kept }, phones))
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
      for (const exitId of await dropLinks(await sweep(host))) {
        inBackground(`checking ${exitId}`, refresh(exitId))
      }
    })
  }

  async function readHost(): Promise<void> {
    try {
      const { exits: host } = await backendHere()
      if (host === undefined) {
        support = { kind: "unsupported" }
        return
      }
      await onRecords(async () => {
        await forgetPlacesWeAreAt()
        await dropRetiredKeys()
        const here = await sweep(host)
        await dropLinks(here)
        await readSupport(host, here)
      })
    } catch (error) {
      support = { kind: "unavailable", reason: messageOf(error) }
    } finally {
      tell()
    }
  }

  async function check(): Promise<void> {
    await readHost()
    await Promise.all([...records.exits().keys()].map(refresh))
  }

  async function watch(): Promise<void> {
    await readHost()
    for (const exitId of records.exits().keys()) {
      const live = liveOf(exitId)
      if (!live.looking) inBackground(`checking ${exitId}`, refresh(exitId))
    }
  }

  async function forgetPhone(phoneId: string, keptAt?: string): Promise<void> {
    const changed = await onRecords(async () => {
      const holders = [...records.exits()].filter(
        ([exitId, record]) =>
          exitId !== keptAt && phonesOf(record).some((phone) => phone.phoneId === phoneId),
      )
      for (const [exitId] of holders) {
        await records.changeExit(exitId, (current) =>
          withPhones(
            current,
            phonesOf(current).filter((phone) => phone.phoneId !== phoneId),
          ),
        )
        const live = liveOf(exitId)
        live.phoneFaults.delete(phoneId)
        live.phoneChecks.delete(phoneId)
      }
      return holders.map(([exitId]) => exitId)
    })
    await Promise.all(changed.map(refresh))
  }

  const pathOf: BotEnvironmentPhones["path"] = (exitId, botId, phone) => {
    const closed = (reason: string) => ({ kind: "closed" as const, reason })
    const record = records.exits().get(exitId)
    if (record === undefined) return closed(`there is no exit "${exitId}"`)
    const live = lives.get(exitId)
    if (record.quarantine !== null || live?.state.kind === "quarantined") {
      const reason = record.quarantine?.reason ?? "it may leak"
      return closed(new ExitUnavailable("quarantined", reason).message)
    }
    if (live?.state.kind !== "up") {
      const reason = live?.state.kind === "down" ? live.state.reason : "it is not checked yet"
      return closed(new ExitUnavailable("down", reason).message)
    }
    const problem =
      live.phoneProblems.get(phone.phoneId) ??
      faultOf(live, phone.phoneId, phoneNetworkOf(phone.vlan))?.reason
    if (problem !== undefined) return closed(problem)
    const link = phonesOf(record).find(
      (candidate) =>
        candidate.phoneId === phone.phoneId &&
        candidate.botId === botId &&
        candidate.mac === phone.mac &&
        candidate.network === phoneNetworkOf(phone.vlan),
    )
    const served = live.applied?.links.some(
      ({ slot, botMac }) => slot === link?.slot && botMac === phone.mac,
    )
    return link === undefined || served !== true || !isChecked(live, link)
      ? closed("the phone's network is not connected to the exit's gateway yet")
      : { kind: "open", ...phoneAddress(link) }
  }

  const phones: BotEnvironmentPhones = {
    path: pathOf,

    async check(exitId, botId, phone, signal) {
      const host = await hostOf()
      const here = await unlessAborted(host.present(owner, within(COMMAND_MS)), signal)
      const holder = holderOf(records.exits(), phone.phoneId)
      const network = phoneNetworkOf(phone.vlan)
      const gateways = here.gateways.filter((gateway) => gateway.exitId !== holder)
      const others = new Map(
        [...records.exits()].map(([id, record]) => [
          id,
          id === holder && id !== exitId
            ? { ...record, phones: phonesOf(record).filter((link) => link.network !== network) }
            : record,
        ]),
      )
      const project = await unlessAborted(host.project(within(COMMAND_MS)), signal)
      const ground = { project, here: { ...here, gateways } }
      const plan = planPhone({ exits: others, exitId, botId, phone, ground })
      if (!plan.ok) throw new Error(plan.reason)
      const { state } = liveOf(exitId)
      if (state.kind !== "up") {
        const reason = "reason" in state ? state.reason : "it is not checked yet"
        throw new ExitUnavailable(state.kind === "quarantined" ? "quarantined" : "down", reason)
      }
    },

    attach: (exitId, botId, phone, signal) =>
      unlessAborted(
        (async () => {
          await forgetPhone(phone.phoneId, exitId)
          await onRecords(async () => {
            const host = await hostOf()
            const here = await sweep(host)
            const project = await host.project(within(COMMAND_MS))
            const exits = records.exits()
            const plan = planPhone({ exits, exitId, botId, phone, ground: { project, here } })
            if (!plan.ok) throw new Error(plan.reason)
            if (plan.record === exits.get(exitId)) return
            await records.changeExit(exitId, (current) =>
              withPhones(current, phonesOf(plan.record)),
            )
          })
          await refresh(exitId)
          const path = pathOf(exitId, botId, phone)
          if (path.kind === "closed") throw new Error(path.reason)
        })(),
        AbortSignal.any([signal, AbortSignal.timeout(ATTACH_MS)]),
      ),

    detach: (phoneId) => forgetPhone(phoneId),
  }

  return {
    phones,
    support: () => support,
    state: (exitId) => viewOf(liveOf(exitId).state),
    setupCommand(exitId) {
      const record = records.exits().get(exitId)
      if (uplink === undefined || record === undefined) return undefined
      const { relay, rotation } = record
      const relays = [relay, ...(rotation === undefined ? [] : [rotation.relay])]
      const ends = new Set(relays.map(({ address, port }) => `${address}:${port}`))
      return `infra/incus/exit-host.sh relay-acl ${exitId} "$(incus network get ${uplink} ipv4.address | cut -d/ -f1)" ${[...ends].join(" ")}`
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
        const secret = deps.secretOf(id, publicKey)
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
      const { address, relay } = tunnel
      await hostOf()
      await onRecords(async () => {
        const record = requireRecord(exitId)
        if (checking(record)) throw new Error("another new key is being checked")
        await refuseSameKey(exitId, record, { publicKey, address, relay })
        const rotation: KeyRotation = { publicKey, address, relay, at: deps.now(), failure: null }
        await tunnel.privateKey.use((text) => deps.secretOf(exitId, publicKey).write(text))
        try {
          await records.changeExit(exitId, (current) => startRotation(current, rotation))
        } catch (error) {
          await dropKey(exitId, publicKey)
          throw error
        }
        if (record.rotation !== undefined) await dropKey(exitId, record.rotation.publicKey)
      })
      inBackground(`checking the new key of ${exitId}`, refresh(exitId))
    },

    async remove(exitId) {
      requireRecord(exitId)
      await tidy()
      await onRecords(async () => {
        const { exits: host } = await backendHere()
        const { publicKey, rotation } = requireRecord(exitId)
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
          await dropKey(exitId, publicKey)
          if (rotation !== undefined) await dropKey(exitId, rotation.publicKey)
          await host?.removeGateway(exitId, owner, within(COMMAND_MS))
        })
      })
      tell()
    },

    async clear(exitId) {
      await records.changeExit(exitId, clearQuarantine)
      dispatch(exitId, { type: "cleared" })
      tellStanding(exitId)
      inBackground(`opening ${exitId}`, refresh(exitId))
    },

    check,
    watch,
    tidy,

    reserve: (exitId, botId, signal) =>
      unlessAborted(
        onRecords(async () => {
          const host = await hostOf()
          const here = await sweep(host)
          const confirmed = listOf((await host.project(within(COMMAND_MS))).confirmed)
          const present = presentFor(here)
          const assignable = present.exitNetworks.filter((name) => confirmed.includes(name))
          const exits = records.exits()
          const plan = linkBot({ exits, exitId, botId, present, assignable })
          if (!plan.ok) throw new Error(plan.reason)
          const network = plan.record.links.find((link) => link.botId === botId)?.network ?? ""
          if (!present.exitNetworks.includes(network)) {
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

    async retryKey(exitId) {
      await onExit(exitId, async () => {
        const record = requireRecord(exitId)
        if (record.quarantine !== null || liveOf(exitId).state.kind === "quarantined") {
          throw new Error("the exit is in quarantine; use it again before you try the new key")
        }
        await records.changeExit(exitId, retryRotation)
      })
      inBackground(`checking the new key of ${exitId}`, refresh(exitId))
    },

    async cancelKey(exitId) {
      await onExit(exitId, async () => {
        const record = requireRecord(exitId)
        if (record.rotation === undefined) throw new Error("the exit has no new key")
        if (checking(record)) throw new Error("the new key is being checked")
        await records.changeExit(exitId, dropRotation)
        await dropKey(exitId, record.rotation.publicKey)
      })
      tell()
    },

    async forgetRetired(exitId, publicKey) {
      await records.changeExit(exitId, (record) => forgetRetired(record, publicKey))
      tell()
    },

    async rebuildGateway(exitId) {
      requireRecord(exitId)
      await deps.image.ready(within(IMAGE_MS))
      const host = await hostOf()
      await onExit(exitId, async () => {
        liveOf(exitId).applied = undefined
        dispatch(exitId, { type: "lock" })
        await closeGateway(host, exitId)
        await host.removeGateway(exitId, owner, within(COMMAND_MS))
      })
      tellStanding(exitId)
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
