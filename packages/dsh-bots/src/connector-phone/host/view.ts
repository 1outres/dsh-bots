import type { PhonePath } from "@loutres/dsh-bot-core"
import type {
  PhoneCommand,
  PhoneGuard,
  PhoneLink,
  PhoneStage,
  PhoneView,
  PoolView,
} from "../shared/pool"
import type { PhoneInspection } from "./device/contract"
import type { PhoneSpec } from "./inventory"
import { botOf, inServiceOf, type PhoneState, type Pool, sameRoute } from "./pool/state"

export interface Observation {
  readonly connection: PhoneInspection["connection"] | null
  readonly battery: number | null
  readonly network: PhoneLink
  readonly problem: string | null
  readonly guard: PhoneGuard | null
}

export const UNSEEN: Observation = {
  connection: null,
  battery: null,
  network: "unknown",
  problem: null,
  guard: null,
}

export interface PoolViewSource {
  readonly pool: Pool
  readonly inventory: readonly PhoneSpec[]
  readonly observed: ReadonlyMap<string, Observation>
  readonly bots: readonly { readonly id: string; readonly name: string }[]
  pathOf(botId: string, spec: PhoneSpec): PhonePath
}

const NEEDS_THE_PHONE: readonly PhoneCommand[] = ["ready", "assign", "route"]

function stageOf(state: PhoneState): PhoneStage {
  switch (state.kind) {
    case "setup":
      return state.dirty === null ? "setup" : "reset"
    case "out":
      return state.why
    case "free":
    case "leased":
    case "kept":
      return state.kind
  }
}

function actionsOf(state: PhoneState, confirmable: boolean): readonly PhoneCommand[] {
  switch (state.kind) {
    case "setup":
      return ["ready", state.next === null ? "assign" : "unreserve", "break", "retire"]
    case "free":
      return ["assign", "break", "retire"]
    case "leased":
      return [...(confirmable ? (["route"] as const) : []), "release", "break", "retire"]
    case "kept":
      return ["assign", "erase", "break", "retire"]
    case "out": {
      const held = state.before.kind === "leased" || state.before.kind === "kept"
      return held ? ["restore", "erase"] : ["restore"]
    }
  }
}

function routedOf(state: PhoneState, spec: PhoneSpec | undefined): boolean {
  const inner = inServiceOf(state)
  if (spec === undefined || (inner.kind !== "leased" && inner.kind !== "kept")) return false
  return sameRoute(inner.route, spec)
}

export function viewPool({ pool, inventory, observed, bots, pathOf }: PoolViewSource): PoolView {
  const names = new Map(bots.map((bot) => [bot.id, bot.name]))
  const specs = new Map(inventory.map((spec) => [spec.id, spec]))
  const phones = pool.phones.map(({ phoneId, state, since, online }): PhoneView => {
    const spec = specs.get(phoneId)
    const botId = botOf(state) ?? null
    const path = spec === undefined || botId === null ? undefined : pathOf(botId, spec)
    const exit = path !== undefined && path.kind !== "direct"
    const routed = exit ? path.kind === "open" : routedOf(state, spec)
    const seen = observed.get(phoneId) ?? UNSEEN
    const lost = online && seen.connection !== null && seen.connection !== "ready"
    const actions = [...actionsOf(state, !exit && !routed), ...(lost ? (["detach"] as const) : [])]
    return {
      id: phoneId,
      listed: spec !== undefined,
      model: spec?.model ?? null,
      ssid: spec?.ssid ?? null,
      vlan: spec?.vlan ?? null,
      stage: stageOf(state),
      botId,
      bot: botId === null ? null : (names.get(botId) ?? botId),
      exit,
      routed,
      since,
      ...seen,
      actions:
        spec === undefined ? actions.filter((name) => !NEEDS_THE_PHONE.includes(name)) : actions,
    }
  })
  return {
    phones,
    waiting: pool.waiting.map((entry) => ({
      ...entry,
      bot: names.get(entry.botId) ?? entry.botId,
    })),
  }
}
