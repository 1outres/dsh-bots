import type { InService, PhoneRecord, PhoneRoute, PhoneState, Pool } from "./domain"

export type { InService, PhoneRecord, PhoneRoute, PhoneState, Pool, WaitingBot } from "./domain"

export type PoolEvent =
  | {
      readonly type: "enlist"
      readonly phones: readonly { readonly phoneId: string; readonly serial: string }[]
    }
  | { readonly type: "link"; readonly phoneId: string; readonly online: boolean }
  | { readonly type: "ready"; readonly phoneId: string; readonly androidId: string }
  | { readonly type: "request"; readonly botId: string; readonly reason: string }
  | { readonly type: "decline"; readonly botId: string }
  | { readonly type: "assign"; readonly phoneId: string; readonly botId: string }
  | { readonly type: "unreserve"; readonly phoneId: string }
  | ({ readonly type: "route"; readonly phoneId: string } & PhoneRoute)
  | { readonly type: "unroute"; readonly phoneId: string }
  | { readonly type: "release"; readonly phoneId: string }
  | { readonly type: "erase"; readonly phoneId: string }
  | { readonly type: "withdraw"; readonly phoneId: string; readonly why: "broken" | "retired" }
  | { readonly type: "restore"; readonly phoneId: string }
  | { readonly type: "forget-bot"; readonly botId: string }

export type PoolRefusalCode =
  | "unknown_phone"
  | "phone_in_use"
  | "phone_out"
  | "phone_not_out"
  | "phone_not_lent"
  | "phone_not_kept"
  | "phone_already_set_up"
  | "not_reset"
  | "bot_has_phone"
  | "already_waiting"

const REASONS: Record<PoolRefusalCode, string> = {
  unknown_phone: "the pool has no such phone",
  phone_in_use: "a bot uses this phone; it must be released first",
  phone_out: "this phone is out of service; put it back first",
  phone_not_out: "this phone is in service",
  phone_not_lent: "no bot has this phone",
  phone_not_kept: "this phone holds no released data",
  phone_already_set_up: "this phone is already set up",
  not_reset: "this phone still holds the earlier bot's Android; reset it to factory settings first",
  bot_has_phone:
    "this bot already has a phone, one that keeps its data, or one that is being set up for it",
  already_waiting: "this bot already waits for a phone",
}

export class PoolRefusal extends Error {
  constructor(readonly code: PoolRefusalCode) {
    super(REASONS[code])
    this.name = "PoolRefusal"
  }
}

export interface PoolContext {
  readonly now: number
  newMark(): string
}

export const EMPTY_POOL: Pool = { phones: [], waiting: [] }

export const inServiceOf = (state: PhoneState): InService =>
  state.kind === "out" ? state.before : state

export function botOf(state: PhoneState): string | undefined {
  const inner = inServiceOf(state)
  switch (inner.kind) {
    case "setup":
      return inner.next ?? undefined
    case "free":
      return undefined
    case "leased":
    case "kept":
      return inner.botId
  }
}

export const phoneOfBot = (pool: Pool, botId: string): PhoneRecord | undefined =>
  pool.phones.find((phone) => botOf(phone.state) === botId)

export const sameRoute = (route: PhoneRoute | null, { ssid, vlan }: PhoneRoute): boolean =>
  route !== null && route.ssid === ssid && route.vlan === vlan

export function recordIn(pool: Pool, phoneId: string): PhoneRecord {
  const phone = pool.phones.find((candidate) => candidate.phoneId === phoneId)
  if (phone === undefined) throw new PoolRefusal("unknown_phone")
  return phone
}

function usable(pool: Pool, phoneId: string): InService {
  const { state } = recordIn(pool, phoneId)
  if (state.kind === "out") throw new PoolRefusal("phone_out")
  return state
}

function put(pool: Pool, phoneId: string, state: PhoneState, now: number): Pool {
  return {
    ...pool,
    phones: pool.phones.map((phone) =>
      phone.phoneId === phoneId ? { ...phone, state, since: now } : phone,
    ),
  }
}

const withoutWaiting = (pool: Pool, botId: string): Pool => ({
  ...pool,
  waiting: pool.waiting.filter((entry) => entry.botId !== botId),
})

function mustHaveNone(pool: Pool, botId: string): void {
  if (phoneOfBot(pool, botId) !== undefined) throw new PoolRefusal("bot_has_phone")
}

function erased(state: InService, next: string | null, context: PoolContext): InService {
  switch (state.kind) {
    case "setup":
      return { ...state, next }
    case "free":
    case "leased":
    case "kept":
      return { kind: "setup", mark: context.newMark(), dirty: state.installation, next }
  }
}

function assigned(pool: Pool, phoneId: string, botId: string, context: PoolContext): Pool {
  const state = usable(pool, phoneId)
  const give = (next: InService) => withoutWaiting(put(pool, phoneId, next, context.now), botId)
  if (state.kind === "leased") throw new PoolRefusal("phone_in_use")
  if (state.kind === "kept" && state.botId === botId) return give({ ...state, kind: "leased" })
  mustHaveNone(pool, botId)
  switch (state.kind) {
    case "setup":
      return give({ ...state, next: botId })
    case "free":
      return give({
        kind: "leased",
        installation: state.installation,
        botId,
        route: null,
      })
    case "kept":
      return give(erased(state, botId, context))
  }
}

function lendFree(pool: Pool, context: PoolContext): Pool {
  const free = pool.phones.find((phone) => phone.state.kind === "free")
  const first = pool.waiting[0]
  if (free === undefined || first === undefined) return pool
  return lendFree(assigned(pool, free.phoneId, first.botId, context), context)
}

function requested(pool: Pool, botId: string, reason: string, context: PoolContext): Pool {
  const own = phoneOfBot(pool, botId)
  if (own?.state.kind === "kept") return assigned(pool, own.phoneId, botId, context)
  mustHaveNone(pool, botId)
  if (pool.waiting.some((entry) => entry.botId === botId)) throw new PoolRefusal("already_waiting")
  return { ...pool, waiting: [...pool.waiting, { botId, reason, since: context.now }] }
}

function madeReady(pool: Pool, phoneId: string, androidId: string, context: PoolContext): Pool {
  const state = usable(pool, phoneId)
  if (state.kind !== "setup") throw new PoolRefusal("phone_already_set_up")
  if (state.dirty?.androidId === androidId) throw new PoolRefusal("not_reset")
  const installation = { mark: state.mark, androidId }
  const next: InService =
    state.next === null
      ? { kind: "free", installation }
      : { kind: "leased", installation, botId: state.next, route: null }
  return put(pool, phoneId, next, context.now)
}

function erase(pool: Pool, phoneId: string, context: PoolContext): Pool {
  const { state } = recordIn(pool, phoneId)
  const inner = inServiceOf(state)
  if (state.kind === "leased") throw new PoolRefusal("phone_in_use")
  if (inner.kind !== "kept" && inner.kind !== "leased") throw new PoolRefusal("phone_not_kept")
  const clean = erased(inner, null, context)
  return put(pool, phoneId, state.kind === "out" ? { ...state, before: clean } : clean, context.now)
}

function forgotten(pool: Pool, botId: string, context: PoolContext): Pool {
  const own = phoneOfBot(pool, botId)
  const rest = withoutWaiting(pool, botId)
  if (own === undefined) return rest
  const clean = erased(inServiceOf(own.state), null, context)
  return put(
    rest,
    own.phoneId,
    own.state.kind === "out" ? { ...own.state, before: clean } : clean,
    context.now,
  )
}

function enlisted(
  pool: Pool,
  phones: Extract<PoolEvent, { type: "enlist" }>["phones"],
  context: PoolContext,
): Pool {
  const known = new Set(pool.phones.map((phone) => phone.phoneId))
  const serials = new Map(phones.map((phone) => [phone.phoneId, phone.serial]))
  const kept = pool.phones.map((phone) =>
    phone.online ? phone : { ...phone, serial: serials.get(phone.phoneId) ?? phone.serial },
  )
  const added = phones
    .filter((phone) => !known.has(phone.phoneId))
    .map(({ phoneId, serial }) => ({
      phoneId,
      serial,
      online: false,
      state: { kind: "setup" as const, mark: context.newMark(), dirty: null, next: null },
      since: context.now,
    }))
  return { ...pool, phones: [...kept, ...added] }
}

function changed(pool: Pool, event: PoolEvent, context: PoolContext): Pool {
  switch (event.type) {
    case "enlist":
      return enlisted(pool, event.phones, context)
    case "link": {
      const { phoneId } = recordIn(pool, event.phoneId)
      return {
        ...pool,
        phones: pool.phones.map((phone) =>
          phone.phoneId === phoneId ? { ...phone, online: event.online } : phone,
        ),
      }
    }
    case "ready":
      return madeReady(pool, event.phoneId, event.androidId, context)
    case "request":
      return requested(pool, event.botId, event.reason, context)
    case "decline":
      return withoutWaiting(pool, event.botId)
    case "assign":
      return assigned(pool, event.phoneId, event.botId, context)
    case "unreserve": {
      const state = usable(pool, event.phoneId)
      if (state.kind !== "setup") throw new PoolRefusal("phone_already_set_up")
      return put(pool, event.phoneId, { ...state, next: null }, context.now)
    }
    case "route": {
      const state = usable(pool, event.phoneId)
      if (state.kind !== "leased") throw new PoolRefusal("phone_not_lent")
      return put(
        pool,
        event.phoneId,
        { ...state, route: { ssid: event.ssid, vlan: event.vlan } },
        context.now,
      )
    }
    case "unroute": {
      const state = usable(pool, event.phoneId)
      if (state.kind !== "leased") throw new PoolRefusal("phone_not_lent")
      return put(pool, event.phoneId, { ...state, route: null }, context.now)
    }
    case "release": {
      const state = usable(pool, event.phoneId)
      if (state.kind !== "leased") throw new PoolRefusal("phone_not_lent")
      return put(pool, event.phoneId, { ...state, kind: "kept" }, context.now)
    }
    case "erase":
      return erase(pool, event.phoneId, context)
    case "withdraw": {
      const before = usable(pool, event.phoneId)
      return put(pool, event.phoneId, { kind: "out", why: event.why, before }, context.now)
    }
    case "restore": {
      const { state } = recordIn(pool, event.phoneId)
      if (state.kind !== "out") throw new PoolRefusal("phone_not_out")
      return put(pool, event.phoneId, state.before, context.now)
    }
    case "forget-bot":
      return forgotten(pool, event.botId, context)
  }
}

export function reducePool(pool: Pool, event: PoolEvent, context: PoolContext): Pool {
  return lendFree(changed(pool, event, context), context)
}
