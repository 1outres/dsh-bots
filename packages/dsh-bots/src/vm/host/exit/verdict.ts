import type { ExitLinkRecord, ExitRecord } from "@loutres/dsh-bot-core"
import type { IncusDevice, IncusInstance } from "../backend/incus/client"
import { NIC_DEVICE } from "../backend/incus/devices"
import { sameDevice } from "../backend/incus/reconfigure"
import type { BotView, ExitLink, ExitProbe, GatewayStatus, HostProbe } from "./contract"
import {
  botExitNic,
  effectiveDevices,
  effectiveNics,
  type GatewayWiring,
  gatewayNics,
} from "./nics"

export type Verdict =
  | { readonly kind: "pass" }
  | { readonly kind: "outage"; readonly problems: readonly string[] }
  | { readonly kind: "leak"; readonly problems: readonly string[] }

export const MAX_HANDSHAKE_AGE_S = 180

const PASS: Verdict = { kind: "pass" }

function verdictOf(leaks: readonly string[], outages: readonly string[] = []): Verdict {
  if (leaks.length > 0) return { kind: "leak", problems: leaks }
  if (outages.length > 0) return { kind: "outage", problems: outages }
  return PASS
}

const when = (condition: boolean, problem: string) => (condition ? [problem] : [])

export function combined(verdicts: readonly Verdict[]): Verdict {
  if (verdicts.length === 0) return verdictOf([], ["nothing was checked"])
  const problems = (kind: "leak" | "outage") =>
    verdicts.flatMap((verdict) => (verdict.kind === kind ? verdict.problems : []))
  return verdictOf(problems("leak"), problems("outage"))
}

export const judgeNics = (instance: IncusInstance, network: string): Verdict =>
  judgeNic(instance, botExitNic(network))

export function judgeNic(instance: IncusInstance, wanted: IncusDevice): Verdict {
  const nics = effectiveNics(instance)
  if (nics.length !== 1) return verdictOf([`the VM has ${nics.length} NICs, not one`])
  return verdictOf(
    when(
      !sameDevice(instance.expanded_devices?.[NIC_DEVICE], wanted),
      `the VM's NIC is not the isolated one on ${wanted.network}`,
    ),
  )
}

export function judgeGatewayNics(instance: IncusInstance, wiring: GatewayWiring): Verdict {
  const wanted = gatewayNics(wiring)
  const found = effectiveDevices(instance)
  const names = [...new Set([...Object.keys(wanted), ...Object.keys(found)])]
  return verdictOf(
    names.flatMap((name) => {
      const nic = wanted[name]
      return when(
        nic === undefined || !sameDevice(found[name], nic),
        `the gateway's NIC ${name} is not as DSH set it up`,
      )
    }),
  )
}

export interface ExpectedGateway {
  readonly record: ExitRecord
  readonly rules: string
  readonly links: readonly ExitLink[]
}

const linkKey = ({ slot, nicMac, botMac }: ExitLink) => `${slot} ${nicMac} ${botMac}`

export function judgeGateway(status: GatewayStatus, expected: ExpectedGateway): Verdict {
  if (status.state === "locked") return verdictOf([], ["the gateway is locked and has no key"])
  if (status.state === "broken") {
    return verdictOf([`the gateway is neither open nor locked: ${status.reason}`])
  }
  const { record } = expected
  const { relay } = record
  const known = new Set(expected.links.map(linkKey))
  const present = new Set(status.links.map(linkKey))
  return verdictOf(
    [
      ...when(status.rules !== expected.rules, "the gateway's firewall rules changed"),
      ...when(status.defaultRoute !== "tunnel", "the gateway's default route is not the tunnel"),
      ...when(status.publicKey !== record.publicKey, "the gateway has another WireGuard key"),
      ...when(
        status.relay.address !== relay.address ||
          status.relay.port !== relay.port ||
          status.relay.publicKey !== relay.publicKey,
        "the gateway uses another relay",
      ),
      ...when(status.address !== record.address, "the gateway has another tunnel address"),
      ...when(
        [...present].some((link) => !known.has(link)),
        "the gateway lets an unknown VM through",
      ),
    ],
    [
      ...when(
        [...known].some((link) => !present.has(link)),
        "the gateway does not know every bot of the exit",
      ),
      ...when(status.dhcp !== "active", "the gateway's DHCP server does not run"),
      ...when(
        status.handshakeAgeS === null || status.handshakeAgeS > MAX_HANDSHAKE_AGE_S,
        "the tunnel has no recent handshake",
      ),
    ],
  )
}

export function judgeExit(probe: ExitProbe): Verdict {
  if (probe.kind === "unreachable") {
    return verdictOf([], [`the exit's address could not be read: ${probe.reason}`])
  }
  return verdictOf(when(!probe.mullvad, `${probe.ip} is not an exit address of Mullvad`))
}

export function judgeHost({ asked, answered, passed }: HostProbe): Verdict {
  return verdictOf(
    [
      ...when(
        answered.length > 0,
        `the VM host answers on the exit's network as ${answered.join(", ")}; its firewall rules are missing`,
      ),
      ...when(
        passed.length > 0,
        `the VM host takes packets from the exit's network (${passed.join(", ")}); its firewall rules are missing`,
      ),
    ],
    when(asked.length === 0, "no address of the VM host is known, so its silence was not checked"),
  )
}

export function judgeHostRules(
  confirmed: string | undefined,
  links: readonly ExitLinkRecord[],
): Verdict {
  const covered = new Set((confirmed ?? "").split(","))
  const open = links.map((link) => link.network).filter((network) => !covered.has(network))
  return verdictOf(
    [],
    when(
      open.length > 0,
      `the administrator has not confirmed the VM host's rules for ${open.join(", ")}`,
    ),
  )
}

export function judgeBot(view: BotView, exitAddress: string): Verdict {
  const { exit } = view
  return verdictOf(
    [
      ...when(view.ipv6 === "open", "the VM reaches the internet over IPv6"),
      ...when(view.reached.length > 0, `the VM reaches ${view.reached.join(", ")}`),
      ...when(
        exit.kind === "answered" && exit.ip !== exitAddress,
        `the VM leaves from another address than the exit's ${exitAddress}`,
      ),
    ],
    exit.kind === "unreachable"
      ? [`the VM does not reach the internet through the exit: ${exit.reason}`]
      : [],
  )
}

export interface ExitCheck {
  readonly exit: Verdict
  readonly bot: Verdict
}

export interface ExitResponse {
  readonly exit:
    | { readonly kind: "none" }
    | { readonly kind: "down" | "quarantine"; readonly reason: string }
  readonly bot:
    | { readonly kind: "none" }
    | { readonly kind: "wait" | "hold"; readonly reason: string }
}

const reasonOf = (verdict: Exclude<Verdict, { kind: "pass" }>) => verdict.problems.join("; ")

function exitResponse(exit: Verdict): ExitResponse["exit"] {
  if (exit.kind === "pass") return { kind: "none" }
  return { kind: exit.kind === "leak" ? "quarantine" : "down", reason: reasonOf(exit) }
}

export function responseTo({ exit, bot }: ExitCheck): ExitResponse {
  if (bot.kind === "leak") {
    return { exit: exitResponse(exit), bot: { kind: "hold", reason: reasonOf(bot) } }
  }
  const waitsFor = exit.kind === "pass" ? bot : exit
  return {
    exit: exitResponse(exit),
    bot: waitsFor.kind === "pass" ? { kind: "none" } : { kind: "wait", reason: reasonOf(waitsFor) },
  }
}
