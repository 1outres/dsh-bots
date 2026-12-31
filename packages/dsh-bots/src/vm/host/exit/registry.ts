import type { ExitLinkRecord, ExitRecord } from "@loutres/dsh-bot-core"
import type { IncusInstance } from "../backend/incus/client"
import { CONFIG_BOT_ID } from "../backend/tags"
import { MAX_LINKS, MAX_SLOT } from "./addressing"
import { allLinks, type Exits, linksOf } from "./links"
import { effectiveNics, GATEWAY_KEY_TAG, GATEWAY_TAG, networkOf } from "./nics"
import { type RouteFacts, routeFactsOf } from "./route"
import type { TunnelConfig } from "./tunnel-config"

export interface GatewayFacts {
  readonly exitId: string
  readonly publicKey: string | undefined
  readonly networks: readonly (string | undefined)[]
}

export interface BotFacts extends RouteFacts {
  readonly botId: string
}

export interface PresentExits {
  readonly gateways: readonly GatewayFacts[]
  readonly bots: readonly BotFacts[]
  readonly exitNetworks: readonly string[]
  readonly phoneNetworks: readonly string[]
}

export interface ExitRequest {
  readonly id: string
  readonly label: string
  readonly config: TunnelConfig
  readonly publicKey: string
  readonly exits: Exits
  readonly present: PresentExits
  readonly now: number
}

export const usesKey = ({ publicKey, rotation }: ExitRecord, key: string): boolean =>
  publicKey === key || rotation?.publicKey === key

export interface LinkRequest {
  readonly exits: Exits
  readonly exitId: string
  readonly botId: string
  readonly present: PresentExits
  readonly assignable: readonly string[]
}

export type ExitPlan =
  | { readonly ok: true; readonly record: ExitRecord }
  | { readonly ok: false; readonly code: ExitRefusal; readonly reason: string }

const REFUSALS = {
  "bad-id": "an exit's id must have 1 to 31 of a-z, 0-9 and -, and start with a letter",
  "bad-label": "an exit needs a name",
  "same-id": "an exit with this id exists",
  "same-key":
    "another exit has this WireGuard key, and one key cannot be used twice; make a new file on Mullvad's site",
  "no-exit": "there is no such exit",
  full: `an exit takes at most ${MAX_LINKS} bots and phones`,
  "no-network":
    "the VM host has no free network for another bot; its administrator must add one (docs/specs/bot-exit.md)",
  unrecorded: "the records of the exits do not match the VM host",
} as const

export type ExitRefusal = keyof typeof REFUSALS

const ID = /^[a-z](?:[a-z0-9-]{0,29}[a-z0-9])?$/

const refused = (code: ExitRefusal, detail?: string): ExitPlan => ({
  ok: false,
  code,
  reason: detail === undefined ? REFUSALS[code] : `${REFUSALS[code]}: ${detail}`,
})

export function gatewayFactsOf(instance: IncusInstance): GatewayFacts {
  const exitId = instance.config[GATEWAY_TAG]
  if (exitId === undefined || exitId === "") {
    throw new Error(`the VM "${instance.name}" is not an exit's gateway`)
  }
  return {
    exitId,
    publicKey: instance.config[GATEWAY_KEY_TAG],
    networks: effectiveNics(instance)
      .filter((nic) => nic.name !== "wan")
      .map(networkOf),
  }
}

export function botFactsOf(instance: IncusInstance): BotFacts {
  const botId = instance.config[CONFIG_BOT_ID]
  if (botId === undefined || botId === "") {
    throw new Error(`the VM "${instance.name}" is not a bot's`)
  }
  return { botId, ...routeFactsOf(instance) }
}

function botProblem(
  { botId, exitId, networks }: BotFacts,
  exits: Exits,
  exitNetworks: ReadonlySet<string | undefined>,
): string | undefined {
  if (exitId !== null && !exits.has(exitId)) {
    return `the VM of bot ${botId} belongs to the exit "${exitId}", which has no record`
  }
  const own = new Set<string | undefined>(
    [...exits.values()]
      .flatMap((exit) => exit.links)
      .filter((link) => link.botId === botId)
      .map((link) => link.network),
  )
  const strange = networks.find((network) => exitNetworks.has(network) && !own.has(network))
  return strange === undefined
    ? undefined
    : `the VM of bot ${botId} is on ${strange}, which its record does not name`
}

const guardedNetworks = (exits: Exits, present: PresentExits) =>
  new Set<string | undefined>([
    ...present.exitNetworks,
    ...present.phoneNetworks,
    ...linksOf(exits).map((link) => link.network),
  ])

export function recordProblem(exits: Exits, present: PresentExits): string | undefined {
  for (const { exitId, publicKey, networks } of present.gateways) {
    const record = exits.get(exitId)
    if (record === undefined) return `the gateway of the exit "${exitId}" has no record`
    if (publicKey === undefined || !usesKey(record, publicKey))
      return `the gateway of the exit "${exitId}" has another key`
    const own = new Set<string | undefined>(allLinks(record).map((link) => link.network))
    if (networks.some((network) => !own.has(network))) {
      return `the gateway of the exit "${exitId}" is on a network its record does not name`
    }
  }
  const exitNetworks = guardedNetworks(exits, present)
  for (const bot of present.bots) {
    const problem = botProblem(bot, exits, exitNetworks)
    if (problem !== undefined) return problem
  }
  return undefined
}

export function planExit(request: ExitRequest): ExitPlan {
  const { id, config, publicKey, exits } = request
  const label = request.label.trim()
  if (!ID.test(id)) return refused("bad-id")
  if (label === "") return refused("bad-label")
  if (exits.has(id)) return refused("same-id")
  const problem = recordProblem(exits, request.present)
  if (problem !== undefined) return refused("unrecorded", problem)
  if ([...exits.values()].some((other) => usesKey(other, publicKey))) return refused("same-key")
  return {
    ok: true,
    record: {
      label,
      publicKey,
      address: config.address,
      relay: config.relay,
      links: [],
      quarantine: null,
      abandoned: [],
      createdAt: request.now,
    },
  }
}

function linkProblem(
  { exits, exitId, botId, present }: LinkRequest,
  record: ExitRecord,
  { network }: ExitLinkRecord,
): string | undefined {
  const own = present.gateways.find((gateway) => gateway.exitId === exitId)
  if (own !== undefined && (own.publicKey === undefined || !usesKey(record, own.publicKey))) {
    return `the gateway of the exit "${exitId}" has another key`
  }
  const beside = [
    ...present.gateways.filter((gateway) => gateway.exitId !== exitId),
    ...present.bots.filter((bot) => bot.botId !== botId),
  ].some((vm) => vm.networks.includes(network))
  if (beside) return `another VM is on ${network}, the network of bot ${botId}`
  const bot = present.bots.find((candidate) => candidate.botId === botId)
  const exitNetworks = guardedNetworks(exits, present)
  return bot === undefined ? undefined : botProblem(bot, exits, exitNetworks)
}

export function freeSlot(taken: readonly ExitLinkRecord[]): number | undefined {
  const used = new Set(taken.map((link) => link.slot))
  for (let slot = 1; slot <= MAX_SLOT; slot++) if (!used.has(slot)) return slot
  return undefined
}

export function linkBot(request: LinkRequest): ExitPlan {
  const { exits, exitId, botId, present, assignable } = request
  const record = exits.get(exitId)
  if (record === undefined) return refused("no-exit")
  const link = record.links.find((candidate) => candidate.botId === botId)
  const problem =
    link === undefined ? recordProblem(exits, present) : linkProblem(request, record, link)
  if (problem !== undefined) return refused("unrecorded", problem)
  if (link !== undefined) return { ok: true, record }
  if (allLinks(record).length >= MAX_LINKS) return refused("full")
  const taken = linksOf(exits)
  const inUse = new Set<string | undefined>([
    ...taken.map((link) => link.network),
    ...present.phoneNetworks,
    ...[...present.gateways, ...present.bots].flatMap((vm) => vm.networks),
  ])
  const network = assignable.find((name) => !inUse.has(name))
  const slot = freeSlot(taken)
  if (network === undefined || slot === undefined) return refused("no-network")
  return { ok: true, record: { ...record, links: [...record.links, { botId, network, slot }] } }
}

export const unlinkBot = (record: ExitRecord, botId: string): ExitRecord => ({
  ...record,
  links: record.links.filter((link) => link.botId !== botId),
})
