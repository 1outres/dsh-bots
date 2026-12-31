import type { AbsentScreen, DeviceStatus, OutlineReading, StillCapture } from "../../android-device"
import type { PhoneView, PoolCommand, PoolView } from "../shared/pool"
import type { PhoneConnections, PhoneDevice } from "./device/contract"
import type { PhoneSpec } from "./inventory"
import { CONNECTION_PROBLEMS, PhoneKeeper } from "./keeper"
import { detourProblem } from "./network"
import {
  botOf,
  inServiceOf,
  type PhoneRecord,
  type PoolEvent,
  PoolRefusal,
  phoneOfBot,
  recordIn,
  sameRoute,
} from "./pool/state"
import type { PoolStore } from "./pool/store"
import type { PhoneRoutes } from "./route"
import { UNSEEN, viewPool } from "./view"

export interface PhoneBots {
  list(): readonly { readonly id: string; readonly name: string }[]
  on(botId: string): boolean
}

export interface PhoneDeskDeps {
  readonly inventory: readonly PhoneSpec[]
  readonly store: PoolStore
  readonly connections: PhoneConnections
  readonly routes: PhoneRoutes
  readonly bots: PhoneBots
  warn(message: string): void
}

export interface OperablePhone {
  readonly device: PhoneDevice
  readonly epoch: string
}

const SCREEN_GONE = "the phone's screen cannot be seen now"
const UNASSIGNED: AbsentScreen = { state: "blocked", reason: "unassigned", detail: null }

function eventOf(
  botId: string,
  command: Exclude<PoolCommand, { type: "ready" | "route" | "detach" }>,
): PoolEvent {
  switch (command.type) {
    case "decline":
      return command
    case "assign":
      return { type: "assign", phoneId: command.phoneId, botId }
    case "break":
      return { type: "withdraw", phoneId: command.phoneId, why: "broken" }
    case "retire":
      return { type: "withdraw", phoneId: command.phoneId, why: "retired" }
    case "unreserve":
    case "release":
    case "erase":
    case "restore":
      return { type: command.type, phoneId: command.phoneId }
  }
}

export class PhoneDesk {
  private readonly keeper: PhoneKeeper
  private readonly listeners = new Set<() => void>()

  constructor(private readonly deps: PhoneDeskDeps) {
    this.keeper = new PhoneKeeper({
      inventory: deps.inventory,
      store: deps.store,
      connections: deps.connections,
      routes: deps.routes,
      on: (botId) => deps.bots.on(botId),
      warn: (message) => deps.warn(message),
      changed: () => this.tell(),
    })
    deps.store.subscribe(() => this.tell())
  }

  view(): PoolView {
    return viewPool({
      pool: this.deps.store.current(),
      inventory: this.deps.inventory,
      observed: this.keeper.observed,
      bots: this.deps.bots.list(),
      pathOf: (botId, spec) => this.deps.routes.pathOf(botId, spec),
    })
  }

  botIds(): readonly string[] {
    return this.deps.bots.list().map((bot) => bot.id)
  }

  phoneOf(botId: string): PhoneView | undefined {
    return this.view().phones.find((phone) => phone.botId === botId)
  }

  usesExit(botId: string): boolean {
    const { inventory, routes } = this.deps
    return inventory.some((spec) => routes.pathOf(botId, spec).kind !== "direct")
  }

  waits(botId: string): boolean {
    return this.deps.store.current().waiting.some((entry) => entry.botId === botId)
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  enforce(): void {
    this.keeper.enforce()
  }

  routesChanged(): boolean {
    this.keeper.enforce()
    this.tell()
    return this.keeper.waitsForItsWay()
  }

  async close(deadline: AbortSignal): Promise<void> {
    await this.keeper.close(deadline)
    this.listeners.clear()
  }

  async sweep(): Promise<readonly Promise<void>[]> {
    const { store, inventory } = this.deps
    await store.apply({
      type: "enlist",
      phones: inventory.map((spec) => ({ phoneId: spec.id, serial: spec.serial })),
    })
    const living = new Set(this.botIds())
    const pool = store.current()
    const known = [
      ...pool.waiting.map((entry) => entry.botId),
      ...this.view().phones.flatMap((phone) => (phone.botId === null ? [] : [phone.botId])),
    ]
    for (const botId of known) {
      if (!living.has(botId)) await store.apply({ type: "forget-bot", botId })
    }
    return this.keeper.sweep()
  }

  checkRequest(botId: string): void {
    const { store } = this.deps
    const own = phoneOfBot(store.current(), botId)
    if (own !== undefined && own.state.kind !== "kept") throw new PoolRefusal("bot_has_phone")
    if (this.waits(botId)) throw new PoolRefusal("already_waiting")
  }

  async request(botId: string, reason: string): Promise<"assigned" | "waiting"> {
    const next = this.nextFor(botId)
    if (next !== undefined) await this.checkLending(botId, next)
    await this.deps.store.apply({ type: "request", botId, reason })
    const own = phoneOfBot(this.deps.store.current(), botId)
    if (own === undefined) return "waiting"
    await this.keeper.settle(own.phoneId)
    return "assigned"
  }

  async release(botId: string): Promise<void> {
    await this.act(botId, { type: "release", phoneId: this.leasedTo(botId).phoneId })
  }

  async act(botId: string, command: PoolCommand): Promise<void> {
    const { store } = this.deps
    switch (command.type) {
      case "decline":
        await store.apply(command)
        return
      case "ready": {
        const spec = this.listed(command.phoneId)
        await this.keeper.inTurn(spec.id, () => this.makeReady(spec))
        break
      }
      case "route": {
        const spec = this.listed(command.phoneId)
        const { ssid, vlan } = spec
        const lent = botOf(recordIn(store.current(), command.phoneId).state)
        if (lent !== undefined && this.deps.routes.pathOf(lent, spec).kind !== "direct") {
          throw new Error(
            "this bot uses a VPN exit, so DSH connects the phone and checks it itself",
          )
        }
        await store.apply({ type: "route", phoneId: command.phoneId, ssid, vlan })
        break
      }
      case "detach":
        await this.detach(command.phoneId)
        break
      case "assign":
        await this.checkLending(botId, command.phoneId)
        await store.apply(eventOf(botId, command))
        break
      default:
        await store.apply(eventOf(botId, command))
    }
    await this.keeper.settle(command.phoneId)
  }

  private nextFor(botId: string): string | undefined {
    const pool = this.deps.store.current()
    const own = phoneOfBot(pool, botId)
    return (own ?? pool.phones.find((phone) => phone.state.kind === "free"))?.phoneId
  }

  private async checkLending(botId: string, phoneId: string): Promise<void> {
    const { routes, inventory } = this.deps
    const spec = inventory.find((candidate) => candidate.id === phoneId)
    if (spec === undefined || routes.pathOf(botId, spec).kind === "direct") return
    await routes.check(botId, spec, this.keeper.signal)
  }

  async use<T>(
    botId: string,
    signal: AbortSignal,
    work: (phone: OperablePhone) => Promise<T>,
  ): Promise<T> {
    const { phoneId, mark } = this.usable(botId)
    return this.keeper.during(phoneId, signal, ({ device, epoch }) =>
      work({ device, epoch: `${epoch}/${mark}` }),
    )
  }

  async interrupt(botId: string): Promise<void> {
    await this.keeper.interrupt(this.usable(botId).phoneId)
  }

  inUse(botId: string): boolean {
    return this.keeper.busy(this.leasedTo(botId).phoneId)
  }

  async look(botId: string, signal: AbortSignal): Promise<DeviceStatus> {
    const { phoneId } = this.usable(botId)
    const seen = this.keeper.observed.get(phoneId) ?? UNSEEN
    if (seen.network !== "open") {
      throw new Error(`the phone cannot be used now: ${seen.problem ?? "it is offline"}`)
    }
    return this.keeper.control(phoneId).device.status(signal)
  }

  checkUsable(botId: string): void {
    this.usable(botId)
  }

  async still(botId: string, signal: AbortSignal): Promise<StillCapture> {
    const { phone, absent } = this.screenOf(botId)
    if (phone === undefined) return absent
    const capture = await this.keeper.control(phone.id).device.still(signal)
    const after = this.screenOf(botId)
    return after.phone?.id === phone.id ? capture : (after.absent ?? UNASSIGNED)
  }

  async outline(botId: string, signal: AbortSignal): Promise<OutlineReading> {
    const { phone } = this.screenOf(botId)
    if (phone === undefined) throw new Error(SCREEN_GONE)
    const reading = await this.keeper.outline(phone.id, signal)
    if (this.screenOf(botId).phone?.id !== phone.id) throw new Error(SCREEN_GONE)
    return reading
  }

  private screenOf(
    botId: string,
  ):
    | { readonly phone: PhoneView; readonly absent?: undefined }
    | { readonly phone?: undefined; readonly absent: AbsentScreen } {
    const phone = this.phoneOf(botId)
    if (phone === undefined) return { absent: UNASSIGNED }
    switch (phone.stage) {
      case "setup":
      case "reset":
      case "free":
      case "kept":
        return { absent: UNASSIGNED }
      case "broken":
      case "retired":
        return { absent: { state: "blocked", reason: "out-of-service", detail: null } }
      case "leased":
        break
    }
    if (phone.listed && !phone.exit && !phone.routed) {
      return { absent: { state: "blocked", reason: "route", detail: null } }
    }
    if (phone.network !== "open") {
      return { absent: { state: "blocked", reason: "network", detail: phone.problem } }
    }
    return { phone }
  }

  private usable(botId: string): { readonly phoneId: string; readonly mark: string } {
    const { state, phoneId } = this.leasedTo(botId)
    if (state.kind !== "leased") {
      throw new Error("the bot's phone is out of service; only the owner can put it back")
    }
    const spec = this.listed(phoneId)
    if (!this.deps.bots.on(botId)) throw new Error("the phone connector is off for this bot")
    const path = this.deps.routes.pathOf(botId, spec)
    if (path.kind === "closed") throw new Error(`the phone stays offline: ${path.reason}`)
    if (path.kind === "direct" && !sameRoute(state.route, spec)) {
      throw new Error(
        `the phone stays offline until the owner confirms in the Phone panel that VLAN ${spec.vlan} leads to this bot's network`,
      )
    }
    return { phoneId, mark: state.installation.mark }
  }

  private leasedTo(botId: string): PhoneRecord {
    const own = phoneOfBot(this.deps.store.current(), botId)
    if (own === undefined || inServiceOf(own.state).kind !== "leased") {
      throw new Error("this bot has no phone; ask the owner for one with phone_request")
    }
    return own
  }

  private listed(phoneId: string): PhoneSpec {
    const spec = this.deps.inventory.find((candidate) => candidate.id === phoneId)
    if (spec === undefined) {
      throw new Error(`the phone "${phoneId}" is not in the settings of the phone connector`)
    }
    return spec
  }

  private async detach(phoneId: string): Promise<void> {
    if (this.keeper.observed.get(phoneId)?.connection === "ready") {
      throw new Error("this phone still answers, so the pool can take it offline itself")
    }
    await this.deps.store.apply({ type: "link", phoneId, online: false })
  }

  private async makeReady(spec: PhoneSpec): Promise<void> {
    const { state, serial } = recordIn(this.deps.store.current(), spec.id)
    if (state.kind === "out") throw new PoolRefusal("phone_out")
    if (state.kind !== "setup") throw new PoolRefusal("phone_already_set_up")
    if (serial !== spec.serial) {
      throw new Error("the phone with the earlier serial must be taken offline first")
    }
    const { device } = this.keeper.control(spec.id)
    const seen = await device.inspect(this.keeper.signal)
    if (seen.connection !== "ready") throw new Error(CONNECTION_PROBLEMS[seen.connection])
    const foreign = seen.mark !== null && seen.mark !== state.mark
    if (foreign || seen.androidId === state.dirty?.androidId) throw new PoolRefusal("not_reset")
    const detour = detourProblem(seen.network, spec)
    if (detour !== null) throw new Error(detour)
    await this.keeper.takeOffline(spec.id)
    if (seen.mark === null) await device.mark(state.mark, this.keeper.signal)
    await this.deps.store.apply({ type: "ready", phoneId: spec.id, androidId: seen.androidId })
  }

  private tell(): void {
    for (const listener of [...this.listeners]) listener()
  }
}
