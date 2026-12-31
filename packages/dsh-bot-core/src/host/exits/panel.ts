import type { BotEnvironmentExits } from "../../exits-contract"
import type {
  BotExitsView,
  BotRoute,
  ExitAddRequest,
  ExitRecord,
  ExitRelay,
  ExitSupport,
  KeyChangeView,
} from "../../shared/exits"
import type { ExitStore } from "./store"

const MAX_CONFIG = 16_384
const MAX_LABEL = 64

export interface ExitsPanelDeps {
  readonly store: Pick<ExitStore, "exits" | "route" | "choose" | "subscribe">
  exits(): BotEnvironmentExits | undefined
  bots(): Iterable<{ readonly id: string; readonly name: string }>
  onBots(listener: () => void): () => void
  onEnvironment(listener: () => void): () => void
  reroute(botId: string): void
}

export interface ExitsPanel {
  view(): BotExitsView
  subscribe(listener: () => void): () => void
  add(request: unknown): Promise<BotExitsView>
  replaceKey(exitId: unknown, config: unknown): Promise<BotExitsView>
  remove(exitId: unknown): Promise<BotExitsView>
  clear(exitId: unknown): Promise<BotExitsView>
  forgetAbandoned(exitId: unknown): Promise<BotExitsView>
  retryKey(exitId: unknown): Promise<BotExitsView>
  cancelKey(exitId: unknown): Promise<BotExitsView>
  forgetRetired(exitId: unknown, publicKey: unknown): Promise<BotExitsView>
  rebuildGateway(exitId: unknown): Promise<BotExitsView>
  check(): Promise<BotExitsView>
  setRoute(botId: unknown, route: unknown): Promise<BotExitsView>
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null

function text(value: unknown, what: string, limit: number): string {
  if (typeof value !== "string" || value.trim() === "") throw new Error(`${what} must be text`)
  if (value.length > limit) throw new Error(`${what} is too long`)
  return value
}

const configOf = (value: unknown) => text(value, "the exit's configuration", MAX_CONFIG)
const exitIdOf = (value: unknown) => text(value, "the exit id", MAX_LABEL)

function addRequestOf(value: unknown): ExitAddRequest {
  if (!isRecord(value)) throw new Error("the exit must be an object")
  return {
    label: text(value.label, "the exit's name", MAX_LABEL).trim(),
    config: configOf(value.config),
  }
}

function routeOf(value: unknown): BotRoute {
  if (isRecord(value)) {
    if (value.kind === "direct") return { kind: "direct" }
    if (value.kind === "exit" && typeof value.exitId === "string") {
      return { kind: "exit", exitId: value.exitId }
    }
  }
  throw new Error("the route must be the direct route or an exit")
}

function supportProblem(support: ExitSupport): string | undefined {
  switch (support.kind) {
    case "ready":
      return undefined
    case "unavailable":
      return `the VM host cannot be read: ${support.reason}`
    case "unsupported":
      return "this VM host cannot have VPN exits"
    case "no-environment":
      return "no bot environment is registered"
  }
}

const relayText = ({ address, port }: ExitRelay) => `${address}:${port}`

function keyChangeOf({ rotation }: ExitRecord): KeyChangeView | null {
  if (rotation === undefined) return null
  const key = { publicKey: rotation.publicKey, relay: relayText(rotation.relay) }
  return rotation.failure === null
    ? { state: "checking", ...key }
    : { state: "failed", ...key, reason: rotation.failure }
}

function roomProblem(
  support: ExitSupport,
  record: ExitRecord | undefined,
  botId: string,
): string | undefined {
  if (support.kind !== "ready" || record === undefined) return undefined
  if (record.links.some((link) => link.botId === botId)) return undefined
  if (record.links.length + (record.phones ?? []).length >= support.botsPerExit) {
    return `one exit takes at most ${support.botsPerExit} bots and phones`
  }
  return support.networks.free === 0
    ? "the VM host has no free network for another bot; its administrator must add one"
    : undefined
}

export function createExitsPanel(deps: ExitsPanelDeps): ExitsPanel {
  const { store } = deps

  const requireExits = (): BotEnvironmentExits => {
    const exits = deps.exits()
    if (exits === undefined) throw new Error("no bot environment is registered")
    return exits
  }

  const view = (): BotExitsView => {
    const exits = deps.exits()
    return {
      support: exits?.support() ?? { kind: "no-environment" },
      exits: [...store.exits()].map(([id, record]) => ({
        id,
        label: record.label,
        publicKey: record.publicKey,
        relay: relayText(record.relay),
        state: exits?.state(id) ?? { kind: "absent" },
        setupCommand: exits?.setupCommand(id) ?? null,
        abandoned: record.abandoned.map((gateway) => gateway.url),
        keyChange: keyChangeOf(record),
        retired: record.retired ?? [],
        phones: (record.phones ?? []).map((phone) => phone.phoneId),
      })),
      routes: [...deps.bots()].map(({ id, name }) => {
        const record = store.route(id)
        return { botId: id, name, route: record?.route ?? null, hold: record?.hold ?? null }
      }),
    }
  }

  const checkExit = (exits: BotEnvironmentExits, exitId: string, botId: string) => {
    const support = exits.support()
    const problem =
      supportProblem(support) ?? roomProblem(support, store.exits().get(exitId), botId)
    if (problem !== undefined) throw new Error(problem)
    const state = exits.state(exitId)
    if (state.kind === "quarantined") throw new Error(`the exit is in quarantine: ${state.reason}`)
  }

  const subscribe = (listener: () => void) => {
    let offExits = deps.exits()?.subscribe(listener)
    const offs = [
      store.subscribe(() => listener()),
      deps.onBots(listener),
      deps.onEnvironment(() => {
        offExits?.()
        offExits = deps.exits()?.subscribe(listener)
        listener()
      }),
    ]
    return () => {
      offExits?.()
      for (const off of offs) off()
    }
  }

  return {
    view,
    subscribe,
    async add(request) {
      await requireExits().add(addRequestOf(request))
      return view()
    },
    async replaceKey(exitId, config) {
      await requireExits().replaceKey(exitIdOf(exitId), configOf(config))
      return view()
    },
    async remove(exitId) {
      await requireExits().remove(exitIdOf(exitId))
      return view()
    },
    async clear(exitId) {
      await requireExits().clear(exitIdOf(exitId))
      return view()
    },
    async forgetAbandoned(exitId) {
      await requireExits().forgetAbandoned(exitIdOf(exitId))
      return view()
    },
    async retryKey(exitId) {
      await requireExits().retryKey(exitIdOf(exitId))
      return view()
    },
    async cancelKey(exitId) {
      await requireExits().cancelKey(exitIdOf(exitId))
      return view()
    },
    async forgetRetired(exitId, publicKey) {
      await requireExits().forgetRetired(
        exitIdOf(exitId),
        text(publicKey, "the public key", MAX_LABEL),
      )
      return view()
    },
    async rebuildGateway(exitId) {
      await requireExits().rebuildGateway(exitIdOf(exitId))
      return view()
    },
    async check() {
      await requireExits().check()
      return view()
    },
    async setRoute(botId, value) {
      const bot = [...deps.bots()].find((item) => item.id === botId)
      if (bot === undefined) throw new Error("the bot does not exist")
      const route = routeOf(value)
      const exits = requireExits()
      if (route.kind === "exit") checkExit(exits, route.exitId, bot.id)
      await store.choose(bot.id, route, await exits.heldExit(bot.id))
      deps.reroute(bot.id)
      return view()
    },
  }
}
