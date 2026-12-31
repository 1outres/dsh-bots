import type { OutlineReading } from "../../android-device"
import { AgentUnavailableError } from "../../vm-agent"
import type { PhoneGuard } from "../shared/pool"
import type {
  PhoneConnection,
  PhoneConnections,
  PhoneInspection,
  PhoneNetwork,
  ReadyPhone,
} from "./device/contract"
import type { PhoneSpec } from "./inventory"
import { isClosed, networkProblem } from "./network"
import { inServiceOf, type PhoneRecord, recordIn, sameRoute } from "./pool/state"
import type { PoolStore } from "./pool/store"
import { addressProblem, guardOf, type PhoneRoutes } from "./route"
import { type Observation, UNSEEN } from "./view"

export interface PhoneKeeperDeps {
  readonly inventory: readonly PhoneSpec[]
  readonly store: PoolStore
  readonly connections: PhoneConnections
  readonly routes: PhoneRoutes
  on(botId: string): boolean
  warn(message: string): void
  changed(): void
}

type Link = Pick<Observation, "network" | "problem">
type Reading = Omit<Observation, "guard">

interface Lease {
  readonly spec: PhoneSpec
  readonly botId: string
  readonly state: Extract<PhoneRecord["state"], { readonly kind: "leased" }>
}

export const CONNECTION_PROBLEMS: Record<
  Exclude<PhoneInspection["connection"], "ready">,
  string
> = {
  absent: "the phone is not connected to the Host by USB, or it is off",
  unauthorized:
    "the phone does not accept the Host's adb key; allow USB debugging on the phone's screen",
  offline: "adb sees the phone but it does not answer",
  booting: "the phone is still starting",
}
const FOREIGN =
  "the phone does not hold the data the pool knows: it was reset outside the pool, or it is another phone"

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

function whenAborted(signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) resolve()
    else signal.addEventListener("abort", () => resolve(), { once: true })
  })
}

export class PhoneKeeper {
  readonly observed = new Map<string, Observation>()
  private readonly calls = new Map<string, number>()
  private readonly turns = new Map<string, Promise<unknown>>()
  private readonly opening = new Set<string>()
  private readonly enforcing = new Set<string>()
  private readonly checking = new Map<string, Promise<void>>()
  private readonly active = new Set<string>()
  private readonly readingGuard = new Set<string>()
  private readonly lifetime = new AbortController()
  private closing = false

  constructor(private readonly deps: PhoneKeeperDeps) {}

  busy(phoneId: string): boolean {
    return (this.calls.get(phoneId) ?? 0) > 0
  }

  mayBeOnline(phoneId: string): boolean {
    return !this.closing && this.permitted(phoneId) !== undefined
  }

  waitsForItsWay(): boolean {
    return this.watched().some((phoneId) => {
      const lease = this.lease(phoneId)
      return (
        lease !== undefined &&
        this.deps.routes.pathOf(lease.botId, lease.spec).kind === "open" &&
        this.observed.get(phoneId)?.network !== "open"
      )
    })
  }

  control(phoneId: string): PhoneConnection {
    return this.connection(phoneId, "control")
  }

  sweep(): readonly Promise<void>[] {
    return this.watched().map((phoneId) => {
      const known = this.checking.get(phoneId)
      if (known !== undefined) return known
      const check = this.settle(phoneId)
        .catch((error: unknown) => this.deps.warn(`phone "${phoneId}": ${messageOf(error)}`))
        .finally(() => this.checking.delete(phoneId))
      this.checking.set(phoneId, check)
      return check
    })
  }

  settle(phoneId: string): Promise<void> {
    this.cutOff(phoneId)
    return this.inTurn(phoneId, () => this.observe(phoneId))
  }

  enforce(): void {
    for (const phoneId of this.watched()) {
      if (this.enforcing.has(phoneId) || this.mayBeOnline(phoneId)) continue
      if (!this.mightBeInUse(phoneId)) continue
      this.enforcing.add(phoneId)
      this.settle(phoneId)
        .catch((error: unknown) => this.deps.warn(`phone "${phoneId}": ${messageOf(error)}`))
        .finally(() => this.enforcing.delete(phoneId))
    }
  }

  async during<T>(
    phoneId: string,
    signal: AbortSignal,
    work: (connection: PhoneConnection) => Promise<T>,
  ): Promise<T> {
    this.count(phoneId, 1)
    try {
      await this.checked(phoneId)
      signal.throwIfAborted()
      this.mustBeOpen(phoneId, "")
      const result = await this.carriedOut(phoneId, signal, work)
      await this.checked(phoneId)
      this.mustBeOpen(phoneId, "; the call may have taken effect, so check before repeating it")
      return result
    } finally {
      this.count(phoneId, -1)
    }
  }

  outline(phoneId: string, signal: AbortSignal): Promise<OutlineReading> {
    return this.connection(phoneId, "operate").device.outline(signal)
  }

  async interrupt(phoneId: string): Promise<void> {
    await this.connection(phoneId, "operate").device.interrupt()
  }

  inTurn<T>(phoneId: string, work: () => Promise<T>): Promise<T> {
    const turn = (this.turns.get(phoneId) ?? Promise.resolve()).then(async () => {
      this.active.add(phoneId)
      try {
        return await work()
      } finally {
        this.active.delete(phoneId)
      }
    })
    this.turns.set(
      phoneId,
      turn.catch(() => undefined),
    )
    return turn
  }

  async takeOffline(phoneId: string): Promise<void> {
    await this.control(phoneId).device.offline(this.lifetime.signal)
    await this.note(phoneId, false)
  }

  async close(deadline: AbortSignal): Promise<void> {
    this.closing = true
    const targets = this.watched().filter((phoneId) => this.mightBeInUse(phoneId))
    await Promise.race([
      Promise.allSettled(targets.map((phoneId) => this.hangUp(phoneId))),
      whenAborted(deadline),
    ])
    this.lifetime.abort(new Error("the phone pool is closed"))
    for (const phoneId of targets) {
      if (this.record(phoneId).online) {
        this.deps.warn(`phone "${phoneId}" could not be taken offline and may still be online`)
      }
    }
  }

  get signal(): AbortSignal {
    return this.lifetime.signal
  }

  private async hangUp(phoneId: string): Promise<void> {
    this.stopCalls(phoneId)
    if (this.active.has(phoneId)) this.control(phoneId).stop()
    await this.takeOffline(phoneId)
  }

  private record(phoneId: string): PhoneRecord {
    return recordIn(this.deps.store.current(), phoneId)
  }

  private connection(phoneId: string, role: "control" | "operate"): PhoneConnection {
    return this.deps.connections.of(phoneId, this.record(phoneId).serial, role)
  }

  private watched(): readonly string[] {
    const listed = new Set(this.deps.inventory.map((spec) => spec.id))
    return this.deps.store
      .current()
      .phones.filter(
        ({ phoneId, online }) =>
          listed.has(phoneId) || online || this.deps.routes.attached(phoneId),
      )
      .map((phone) => phone.phoneId)
  }

  private leased(phoneId: string): Lease | undefined {
    const { state, serial } = this.record(phoneId)
    const spec = this.deps.inventory.find((candidate) => candidate.id === phoneId)
    return spec === undefined || spec.serial !== serial || state.kind !== "leased"
      ? undefined
      : { spec, botId: state.botId, state }
  }

  private lease(phoneId: string): Lease | undefined {
    const lease = this.leased(phoneId)
    return lease !== undefined && this.deps.on(lease.botId) ? lease : undefined
  }

  private permitted(phoneId: string): Lease | undefined {
    const lease = this.lease(phoneId)
    if (lease === undefined) return undefined
    const path = this.deps.routes.pathOf(lease.botId, lease.spec)
    const open = path.kind === "direct" ? sameRoute(lease.state.route, lease.spec) : true
    return path.kind !== "closed" && open ? lease : undefined
  }

  private mightBeInUse(phoneId: string): boolean {
    return this.busy(phoneId) || this.opening.has(phoneId) || this.record(phoneId).online
  }

  private count(phoneId: string, change: 1 | -1): void {
    this.calls.set(phoneId, (this.calls.get(phoneId) ?? 0) + change)
  }

  private cutOff(phoneId: string): void {
    if (this.mayBeOnline(phoneId)) return
    this.stopCalls(phoneId)
    if (this.opening.has(phoneId)) this.control(phoneId).stop()
  }

  private stopCalls(phoneId: string): void {
    if (this.busy(phoneId)) this.connection(phoneId, "operate").stop()
  }

  private async carriedOut<T>(
    phoneId: string,
    signal: AbortSignal,
    work: (connection: PhoneConnection) => Promise<T>,
  ): Promise<T> {
    const connection = this.connection(phoneId, "operate")
    try {
      return await work(connection)
    } catch (error) {
      if (signal.aborted || error instanceof AgentUnavailableError) connection.stop()
      this.checked(phoneId).catch((failure: unknown) =>
        this.deps.warn(`phone "${phoneId}": ${messageOf(failure)}`),
      )
      throw error
    }
  }

  private checked(phoneId: string): Promise<void> {
    return this.inTurn(phoneId, async () => {
      if (await this.stillOpen(phoneId)) return
      await this.observe(phoneId)
    })
  }

  private async stillOpen(phoneId: string): Promise<boolean> {
    const lease = this.permitted(phoneId)
    if (this.closing || lease === undefined) return false
    if (this.observed.get(phoneId)?.network !== "open") return false
    try {
      const network = await this.control(phoneId).device.network(this.lifetime.signal)
      return (
        networkProblem(network, lease.spec) === null &&
        (await this.wayProblem(phoneId, lease)) === null
      )
    } catch {
      return false
    }
  }

  private mustBeOpen(phoneId: string, after: string): void {
    const seen = this.observed.get(phoneId) ?? UNSEEN
    if (this.mayBeOnline(phoneId) && seen.network === "open") return
    const why = seen.problem ?? "it was taken offline"
    throw new Error(`the phone cannot be used now: ${why}${after}`)
  }

  private async observe(phoneId: string): Promise<void> {
    if (this.closing) return
    const seen = await this.reconcile(phoneId)
    if (this.closing) return
    await this.letGo(phoneId)
    const botId = seen.connection === "ready" ? this.exitBotOf(phoneId) : undefined
    const known = this.observed.get(phoneId)?.guard ?? null
    this.show(phoneId, { ...seen, guard: botId === undefined ? null : known })
    if (botId !== undefined) void this.refreshGuard(phoneId, botId)
  }

  private exitBotOf(phoneId: string): string | undefined {
    const lease = this.leased(phoneId)
    if (lease === undefined) return undefined
    return this.deps.routes.pathOf(lease.botId, lease.spec).kind === "direct"
      ? undefined
      : lease.botId
  }

  private async refreshGuard(phoneId: string, botId: string): Promise<void> {
    if (this.readingGuard.has(phoneId)) return
    this.readingGuard.add(phoneId)
    const guard = await this.readGuard(phoneId)
    this.readingGuard.delete(phoneId)
    const seen = this.observed.get(phoneId)
    if (this.closing || seen?.connection !== "ready" || this.exitBotOf(phoneId) !== botId) return
    this.show(phoneId, { ...seen, guard })
  }

  private async readGuard(phoneId: string): Promise<PhoneGuard | null> {
    try {
      return guardOf(await this.control(phoneId).device.restrictions(this.lifetime.signal))
    } catch (error) {
      return { kind: "unread", reason: messageOf(error) }
    }
  }

  private show(phoneId: string, seen: Observation): void {
    const before = this.observed.get(phoneId)
    if (JSON.stringify(before) === JSON.stringify(seen)) return
    this.observed.set(phoneId, seen)
    if (seen.problem !== null && seen.problem !== before?.problem) {
      this.deps.warn(`phone "${phoneId}": ${seen.problem}`)
    }
    this.deps.changed()
  }

  private async letGo(phoneId: string): Promise<void> {
    const { routes } = this.deps
    if (!routes.attached(phoneId)) return
    const lease = this.leased(phoneId)
    if (lease !== undefined && routes.pathOf(lease.botId, lease.spec).kind !== "direct") return
    try {
      await routes.detach(phoneId)
    } catch (error) {
      this.deps.warn(`phone "${phoneId}" is still on its VPN exit: ${messageOf(error)}`)
    }
  }

  private async wayProblem(phoneId: string, { spec, botId }: Lease): Promise<string | null> {
    const path = this.deps.routes.pathOf(botId, spec)
    if (path.kind === "direct") return null
    if (path.kind === "closed") return path.reason
    const seen = await this.control(phoneId).device.path(this.lifetime.signal)
    return addressProblem(seen, path, spec)
  }

  private async connect(
    phoneId: string,
    network: PhoneNetwork,
    { spec, botId, state }: Lease,
  ): Promise<Link> {
    const link = await this.shut(phoneId, network, null)
    if (link.network !== "closed") return link
    if (state.route !== null) await this.deps.store.apply({ type: "unroute", phoneId })
    try {
      await this.deps.routes.attach(botId, spec, this.lifetime.signal)
    } catch (error) {
      return { ...link, problem: messageOf(error) }
    }
    return this.open(phoneId)
  }

  private async reconcile(phoneId: string): Promise<Reading> {
    const control = this.control(phoneId)
    let seen: PhoneInspection
    try {
      seen = await control.device.inspect(this.lifetime.signal)
    } catch (error) {
      if (error instanceof AgentUnavailableError) control.stop()
      return { ...UNSEEN, problem: messageOf(error) }
    }
    if (seen.connection !== "ready") {
      const { connection } = seen
      return { ...UNSEEN, connection, problem: CONNECTION_PROBLEMS[connection] }
    }
    const facts = { connection: seen.connection, battery: seen.battery }
    return { ...facts, ...(await this.steer(phoneId, seen)) }
  }

  private async steer(phoneId: string, seen: ReadyPhone): Promise<Link> {
    const inner = inServiceOf(this.record(phoneId).state)
    if (inner.kind === "setup") {
      if (inner.dirty?.androidId === seen.androidId) return this.shut(phoneId, seen.network, null)
      await this.note(phoneId, false)
      return { network: "unmanaged", problem: null }
    }
    const { mark, androidId } = inner.installation
    if (seen.mark !== mark || seen.androidId !== androidId) {
      return this.shut(phoneId, seen.network, FOREIGN)
    }
    const lease = this.closing ? undefined : this.lease(phoneId)
    if (lease === undefined) return this.shut(phoneId, seen.network, null)
    if (this.deps.routes.pathOf(lease.botId, lease.spec).kind === "closed") {
      return this.connect(phoneId, seen.network, lease)
    }
    if (this.permitted(phoneId) === undefined) return this.shut(phoneId, seen.network, null)
    const problem = await this.openProblem(phoneId, seen.network, lease)
    if (problem === null) {
      await this.note(phoneId, true)
      return { network: "open", problem: null }
    }
    return isClosed(seen.network)
      ? this.open(phoneId)
      : this.shut(phoneId, seen.network, `the phone left its network and was closed: ${problem}`)
  }

  private async openProblem(
    phoneId: string,
    network: PhoneNetwork,
    lease: Lease,
  ): Promise<string | null> {
    try {
      return networkProblem(network, lease.spec) ?? (await this.wayProblem(phoneId, lease))
    } catch (error) {
      return messageOf(error)
    }
  }

  private async open(phoneId: string): Promise<Link> {
    const lease = this.permitted(phoneId)
    if (lease === undefined) return this.shut(phoneId, undefined, null)
    await this.note(phoneId, true)
    if (!this.mayBeOnline(phoneId)) return this.shut(phoneId, undefined, null)
    this.opening.add(phoneId)
    let problem: string | null
    try {
      const network = await this.control(phoneId).device.online(
        lease.spec.ssid,
        this.lifetime.signal,
      )
      problem = networkProblem(network, lease.spec) ?? (await this.wayProblem(phoneId, lease))
    } catch (error) {
      problem = messageOf(error)
    } finally {
      this.opening.delete(phoneId)
    }
    if (!this.mayBeOnline(phoneId)) return this.shut(phoneId, undefined, null)
    return problem === null
      ? { network: "open", problem: null }
      : this.shut(phoneId, undefined, problem)
  }

  private async shut(
    phoneId: string,
    network: PhoneNetwork | undefined,
    problem: string | null,
  ): Promise<Link> {
    if (this.closing) return { network: "unknown", problem }
    this.stopCalls(phoneId)
    if (network !== undefined && isClosed(network)) {
      await this.note(phoneId, false)
      return { network: "closed", problem }
    }
    try {
      await this.takeOffline(phoneId)
      return { network: "closed", problem }
    } catch (error) {
      return { network: "unknown", problem: messageOf(error) }
    }
  }

  private async note(phoneId: string, online: boolean): Promise<void> {
    if (this.record(phoneId).online === online) return
    await this.deps.store.apply({ type: "link", phoneId, online })
  }
}
