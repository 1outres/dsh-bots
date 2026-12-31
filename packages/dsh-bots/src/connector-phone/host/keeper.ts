import { AgentUnavailableError } from "../../vm-agent"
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
import { type Observation, UNSEEN } from "./view"

export interface PhoneKeeperDeps {
  readonly inventory: readonly PhoneSpec[]
  readonly store: PoolStore
  readonly connections: PhoneConnections
  on(botId: string): boolean
  warn(message: string): void
  changed(): void
}

type Link = Pick<Observation, "network" | "problem">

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
  private readonly lifetime = new AbortController()
  private closing = false

  constructor(private readonly deps: PhoneKeeperDeps) {}

  busy(phoneId: string): boolean {
    return (this.calls.get(phoneId) ?? 0) > 0
  }

  mayBeOnline(phoneId: string): boolean {
    return !this.closing && this.permitted(phoneId) !== undefined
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
      .phones.filter((phone) => listed.has(phone.phoneId) || phone.online)
      .map((phone) => phone.phoneId)
  }

  private permitted(phoneId: string): PhoneSpec | undefined {
    const { state, serial } = this.record(phoneId)
    const spec = this.deps.inventory.find((candidate) => candidate.id === phoneId)
    if (spec === undefined || spec.serial !== serial || state.kind !== "leased") return undefined
    return sameRoute(state.route, spec) && this.deps.on(state.botId) ? spec : undefined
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
    const spec = this.permitted(phoneId)
    if (this.closing || spec === undefined) return false
    if (this.observed.get(phoneId)?.network !== "open") return false
    try {
      const network = await this.control(phoneId).device.network(this.lifetime.signal)
      return networkProblem(network, spec) === null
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
    const before = this.observed.get(phoneId)
    if (JSON.stringify(before) === JSON.stringify(seen)) return
    this.observed.set(phoneId, seen)
    if (seen.problem !== null && seen.problem !== before?.problem) {
      this.deps.warn(`phone "${phoneId}": ${seen.problem}`)
    }
    this.deps.changed()
  }

  private async reconcile(phoneId: string): Promise<Observation> {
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
    const spec = this.closing ? undefined : this.permitted(phoneId)
    if (spec === undefined) return this.shut(phoneId, seen.network, null)
    const problem = networkProblem(seen.network, spec)
    if (problem === null) {
      await this.note(phoneId, true)
      return { network: "open", problem: null }
    }
    return isClosed(seen.network)
      ? this.open(phoneId, spec)
      : this.shut(phoneId, seen.network, `the phone left its network and was closed: ${problem}`)
  }

  private async open(phoneId: string, spec: PhoneSpec): Promise<Link> {
    await this.note(phoneId, true)
    if (!this.mayBeOnline(phoneId)) return this.shut(phoneId, undefined, null)
    this.opening.add(phoneId)
    let problem: string | null
    try {
      const network = await this.control(phoneId).device.online(spec.ssid, this.lifetime.signal)
      problem = networkProblem(network, spec)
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
