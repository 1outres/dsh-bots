import type { BotRoute, BotRouteRecord, ExitRecord } from "@loutres/dsh-bot-core"
import type { IncusInstance } from "../backend/incus/client"
import { EXIT_TAG, effectiveNics, networkOf } from "./nics"

export type RouteReading =
  | { readonly kind: "recorded"; readonly record: BotRouteRecord }
  | { readonly kind: "missing" }
  | { readonly kind: "unreadable"; readonly reason: string }

export interface RouteFacts {
  readonly exitId: string | null
  readonly networks: readonly (string | undefined)[]
}

export interface RouteContext {
  readonly botId: string
  readonly exits: ReadonlyMap<string, ExitRecord>
  readonly exitNetworks: readonly string[]
}

export type RouteDecision =
  | { readonly kind: "create"; readonly route: BotRoute }
  | { readonly kind: "keep"; readonly route: BotRoute }
  | { readonly kind: "switch"; readonly from: string | null; readonly to: BotRoute }
  | { readonly kind: "refuse"; readonly reason: string }
  | { readonly kind: "halt"; readonly reason: string }

export function routeReadingOf(read: () => BotRouteRecord | undefined): RouteReading {
  try {
    const record = read()
    return record === undefined ? { kind: "missing" } : { kind: "recorded", record }
  } catch (error) {
    return { kind: "unreadable", reason: error instanceof Error ? error.message : String(error) }
  }
}

export function routeFactsOf(instance: IncusInstance): RouteFacts {
  const tag = instance.config[EXIT_TAG]
  return {
    exitId: tag === undefined || tag === "" ? null : tag,
    networks: effectiveNics(instance).map(networkOf),
  }
}

const refuse = (reason: string): RouteDecision => ({ kind: "refuse", reason })
const halt = (reason: string): RouteDecision => ({ kind: "halt", reason })

const onHold = (reason: string) => `the bot is on hold: ${reason}`

function networkIn({ exits, botId }: RouteContext, exitId: string): string | { problem: string } {
  const exit = exits.get(exitId)
  if (exit === undefined) {
    return { problem: `the bot's record names the exit "${exitId}", which is gone` }
  }
  const link = exit.links.find((candidate) => candidate.botId === botId)
  return link?.network ?? { problem: `the exit "${exitId}" has no network for this bot` }
}

function recordOf(reading: RouteReading): BotRouteRecord | string {
  switch (reading.kind) {
    case "recorded":
      return reading.record
    case "missing":
      return "the bot has no record of its route; choose its route again"
    case "unreadable":
      return `the record of the bot's route cannot be read (${reading.reason}); choose its route again`
  }
}

function forNewVm(record: BotRouteRecord, context: RouteContext): RouteDecision {
  const { route, hold } = record
  if (hold !== null) return refuse(onHold(hold.reason))
  if (route.kind === "exit") {
    const network = networkIn(context, route.exitId)
    if (typeof network !== "string") return refuse(network.problem)
  }
  return { kind: "create", route }
}

function forDirect(
  record: BotRouteRecord,
  { exitId }: RouteFacts,
  onExitNetwork: boolean,
): RouteDecision {
  if (exitId !== null) {
    return record.releasedFrom === exitId
      ? { kind: "switch", from: exitId, to: record.route }
      : halt(`the VM belongs to the exit "${exitId}", and its owner did not release it from there`)
  }
  return onExitNetwork
    ? halt("the VM is on an exit's network, but its record and its tag do not name that exit")
    : { kind: "keep", route: record.route }
}

function forExit(
  route: Extract<BotRoute, { readonly kind: "exit" }>,
  { exitId, networks }: RouteFacts,
  context: RouteContext,
): RouteDecision {
  const network = networkIn(context, route.exitId)
  if (typeof network !== "string") return halt(network.problem)
  if (exitId !== route.exitId) return { kind: "switch", from: exitId, to: route }
  return networks.length === 1 && networks[0] === network
    ? { kind: "keep", route }
    : halt(`the VM's NICs are not only on its own network of the exit "${route.exitId}"`)
}

export function onItsRoute(
  record: BotRouteRecord | null,
  { exitId, networks }: RouteFacts,
  { botId, exits }: Pick<RouteContext, "botId" | "exits">,
): boolean {
  if (record === null || record.hold !== null) return false
  const { route } = record
  if (route.kind === "exit") {
    const link = exits.get(route.exitId)?.links.find((candidate) => candidate.botId === botId)
    return (
      link !== undefined &&
      exitId === route.exitId &&
      networks.length === 1 &&
      networks[0] === link.network
    )
  }
  const taken = new Set<string | undefined>(
    [...exits.values()].flatMap((exit) => exit.links.map((link) => link.network)),
  )
  return exitId === null && !networks.some((network) => taken.has(network))
}

export function decideRoute(
  reading: RouteReading,
  vm: RouteFacts | undefined,
  context: RouteContext,
): RouteDecision {
  const record = recordOf(reading)
  const onExitNetwork =
    vm?.networks.some((network) => context.exitNetworks.includes(network ?? "")) ?? false
  if (typeof record === "string") {
    return vm === undefined ? refuse(record) : halt(record)
  }
  if (vm === undefined) return forNewVm(record, context)
  if (record.hold !== null) return halt(onHold(record.hold.reason))
  return record.route.kind === "direct"
    ? forDirect(record, vm, onExitNetwork)
    : forExit(record.route, vm, context)
}
