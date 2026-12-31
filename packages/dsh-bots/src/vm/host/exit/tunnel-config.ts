import type { ExitRelay } from "@loutres/dsh-bot-core"
import { isIpv4 } from "./addressing"
import { isWireguardKey, PrivateKey } from "./private-key"

export interface TunnelConfig {
  readonly privateKey: PrivateKey
  readonly address: string
  readonly relay: ExitRelay
}

export const TUNNEL_DNS = "10.64.0.1"

const REASONS = {
  syntax: "it is not a WireGuard configuration",
  "missing-section": "it needs one [Interface] and one [Peer] section",
  duplicate: "it gives a section or a setting twice",
  command:
    "it runs commands or changes routes (PostUp, Table and the like); turn off the kill switch when you make the file, since the exit has its own",
  unsupported: "it has a setting an exit does not support",
  "private-key": "its PrivateKey is missing or is not a WireGuard key",
  "relay-key": "the peer's PublicKey is missing or is not a WireGuard key",
  address: "its Address must have one IPv4 address with /32",
  endpoint: "the peer's Endpoint must be an IPv4 address and a port",
  "allowed-ips": "the peer's AllowedIPs must have 0.0.0.0/0",
  dns: `its DNS must be ${TUNNEL_DNS}; make the file without content blocking`,
} as const

export type TunnelConfigProblem = keyof typeof REASONS

export class TunnelConfigError extends Error {
  override readonly name = "TunnelConfigError"

  constructor(
    readonly code: TunnelConfigProblem,
    readonly line?: number,
  ) {
    super(
      `the VPN configuration cannot be used: ${REASONS[code]}${line === undefined ? "" : ` (line ${line})`}`,
    )
  }
}

const SETTINGS = {
  interface: ["privatekey", "address", "dns"],
  peer: ["publickey", "allowedips", "endpoint"],
} as const

type Section = keyof typeof SETTINGS

const COMMANDS = ["preup", "postup", "predown", "postdown", "table", "saveconfig"]

type Values = ReadonlyMap<string, string>

function sectionOf(text: string, line: number): Section {
  const name = /^\[(\w+)\]$/.exec(text)?.[1]?.toLowerCase()
  if (name === "interface" || name === "peer") return name
  throw new TunnelConfigError("syntax", line)
}

function settingOf(section: Section, text: string, line: number): readonly [string, string] {
  const at = text.indexOf("=")
  const name = text.slice(0, at).trim().toLowerCase()
  const value = text.slice(at + 1).trim()
  if (at < 1 || value === "") throw new TunnelConfigError("syntax", line)
  if (COMMANDS.includes(name)) throw new TunnelConfigError("command", line)
  if (!(SETTINGS[section] as readonly string[]).includes(name)) {
    throw new TunnelConfigError("unsupported", line)
  }
  return [name, value]
}

function sectionsOf(text: string): Readonly<Record<Section, Values>> {
  const sections = new Map<Section, Map<string, string>>()
  let current: Section | undefined
  for (const [index, raw] of text.split(/\r?\n/).entries()) {
    const line = index + 1
    const content = (raw.split("#")[0] as string).trim()
    if (content === "") continue
    if (content.startsWith("[")) {
      current = sectionOf(content, line)
      if (sections.has(current)) throw new TunnelConfigError("duplicate", line)
      sections.set(current, new Map())
      continue
    }
    if (current === undefined) throw new TunnelConfigError("syntax", line)
    const [name, value] = settingOf(current, content, line)
    const values = sections.get(current) as Map<string, string>
    if (values.has(name)) throw new TunnelConfigError("duplicate", line)
    values.set(name, value)
  }
  const own = sections.get("interface")
  const peer = sections.get("peer")
  if (own === undefined || peer === undefined) throw new TunnelConfigError("missing-section")
  return { interface: own, peer }
}

const listOf = (value: string | undefined) =>
  value === undefined ? [] : value.split(",").map((item) => item.trim())

function addressOf(value: string | undefined): string {
  const own = listOf(value).filter((item) => !item.includes(":"))
  const [address, prefix, ...rest] = (own[0] ?? "").split("/")
  if (own.length !== 1 || rest.length > 0 || prefix !== "32" || !isIpv4(address as string)) {
    throw new TunnelConfigError("address")
  }
  return address as string
}

function relayOf(peer: Values): ExitRelay {
  const publicKey = peer.get("publickey")
  if (publicKey === undefined || !isWireguardKey(publicKey)) {
    throw new TunnelConfigError("relay-key")
  }
  if (!listOf(peer.get("allowedips")).includes("0.0.0.0/0")) {
    throw new TunnelConfigError("allowed-ips")
  }
  const [, address, digits] = /^([\d.]+):(\d{1,5})$/.exec(peer.get("endpoint") ?? "") ?? []
  const port = Number(digits)
  if (address === undefined || !isIpv4(address) || port < 1 || port > 65535) {
    throw new TunnelConfigError("endpoint")
  }
  return { address, port, publicKey }
}

export function parseTunnelConfig(text: string): TunnelConfig {
  const { interface: own, peer } = sectionsOf(text)
  const privateKey = PrivateKey.parse(own.get("privatekey") ?? "")
  if (privateKey === undefined) throw new TunnelConfigError("private-key")
  const address = addressOf(own.get("address"))
  if (listOf(own.get("dns")).some((server) => server !== TUNNEL_DNS)) {
    throw new TunnelConfigError("dns")
  }
  return { privateKey, address, relay: relayOf(peer) }
}
