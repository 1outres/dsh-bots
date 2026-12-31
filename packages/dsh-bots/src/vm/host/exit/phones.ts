import type { ExitLinkRecord, ExitPhone, ExitRecord, PhoneLinkRecord } from "@loutres/dsh-bot-core"
import { listOf } from "../lists"
import { MAX_LINKS } from "./addressing"
import type { ExitProject, ExitsHere } from "./host"
import { allLinks, type Exits, linksOf, phonesOf, withPhones } from "./links"
import { freeSlot } from "./registry"

export interface PhoneGround {
  readonly project: ExitProject
  readonly here: ExitsHere
}

export interface PhoneRequest {
  readonly exits: Exits
  readonly exitId: string
  readonly botId: string
  readonly phone: ExitPhone
  readonly ground: PhoneGround
}

export type PhonePlan =
  | { readonly ok: true; readonly record: ExitRecord }
  | { readonly ok: false; readonly reason: string }

const DOCS = "docs/specs/bot-phone.md"

export const phoneNetworkOf = (vlan: number) => `dshp-${vlan}`

export function holderOf(exits: Exits, phoneId: string): string | undefined {
  return [...exits].find(([, record]) =>
    phonesOf(record).some((phone) => phone.phoneId === phoneId),
  )?.[0]
}

export function groundProblem(
  { project, here }: PhoneGround,
  exits: Exits,
  exitId: string,
  network: string,
): string | undefined {
  if (!project.phoneNetworks.includes(network)) {
    return `the VM host has no network ${network} for this phone; its administrator must add it (${DOCS})`
  }
  if (project.networks.includes(network) || project.uplink === network) {
    return `${network} is also one for bots, so a bot could take what the phone receives; its administrator must keep it for the phone alone (${DOCS})`
  }
  if (!listOf(project.confirmed).includes(network)) {
    return `the administrator has not confirmed the VM host's rules for ${network} (${DOCS})`
  }
  const holders = [
    ...here.bots,
    ...here.gateways.filter((gateway) => gateway.exitId !== exitId),
  ].flatMap((vm) => vm.networks)
  const recorded = [...exits].flatMap(([id, record]) =>
    (id === exitId ? record.links : allLinks(record)).map((link) => link.network),
  )
  return here.foreignNetworks.includes(network) ||
    holders.includes(network) ||
    recorded.includes(network)
    ? `another VM is on ${network}, the network of this phone`
    : undefined
}

export function planPhone({ exits, exitId, botId, phone, ground }: PhoneRequest): PhonePlan {
  const refused = (reason: string): PhonePlan => ({ ok: false, reason })
  const record = exits.get(exitId)
  if (record === undefined) return refused(`there is no exit "${exitId}"`)
  if (!record.links.some((link) => link.botId === botId)) {
    return refused("the bot's VM is not on this exit yet, so its phone cannot be either")
  }
  const network = phoneNetworkOf(phone.vlan)
  const problem = groundProblem(ground, exits, exitId, network)
  if (problem !== undefined) return refused(problem)
  const others = [...exits.values()]
    .flatMap(phonesOf)
    .filter((link) => link.phoneId !== phone.phoneId)
  if (others.some((link) => link.network === network)) {
    return refused(`another phone is on ${network}`)
  }
  const macs = [...ground.here.macs.values(), ...others.map((link) => link.mac)]
  if (macs.includes(phone.mac)) {
    return refused(`the MAC ${phone.mac} of this phone is also another device's`)
  }
  const known = phonesOf(record).find((candidate) => candidate.phoneId === phone.phoneId)
  if (known?.botId === botId && known.network === network && known.mac === phone.mac) {
    return { ok: true, record }
  }
  const kept = phonesOf(record).filter((candidate) => candidate !== known)
  if (record.links.length + kept.length >= MAX_LINKS) {
    return refused(`an exit takes at most ${MAX_LINKS} bots and phones`)
  }
  const slot = freeSlot(linksOf(exits))
  if (slot === undefined) return refused("the exits have no free number for another phone")
  const link: PhoneLinkRecord = {
    phoneId: phone.phoneId,
    botId,
    network,
    slot,
    mac: phone.mac,
  }
  return { ok: true, record: withPhones(record, [...kept, link]) }
}

export interface ServedPhones {
  readonly record: ExitRecord
  readonly problems: ReadonlyMap<string, string>
}

export function servedPhones(
  record: ExitRecord,
  exitId: string,
  ground: PhoneGround,
  exits: Exits,
): ServedPhones {
  const problems = new Map<string, string>()
  const phones = phonesOf(record).filter(({ phoneId, network }) => {
    const problem = groundProblem(ground, exits, exitId, network)
    if (problem !== undefined) problems.set(phoneId, problem)
    return problem === undefined
  })
  return { record: withPhones(record, phones), problems }
}

export const phoneAddress = ({ slot }: ExitLinkRecord) => ({
  address: `10.241.${slot}.10`,
  gateway: `10.241.${slot}.1`,
})
