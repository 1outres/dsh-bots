import type { ExitRelay } from "@loutres/dsh-bot-core"
import type { TunnelConfig } from "./tunnel-config"

export interface ExitLink {
  readonly slot: number
  readonly nicMac: string
  readonly botMac: string
}

export type ExitLinks = readonly [ExitLink, ...ExitLink[]]

export interface GatewaySetup {
  readonly wanMac: string
  readonly tunnel: TunnelConfig
  readonly links: ExitLinks
}

export type GatewayStatus =
  | { readonly state: "locked"; readonly rules: string }
  | { readonly state: "broken"; readonly rules: string; readonly reason: string }
  | {
      readonly state: "open"
      readonly rules: string
      readonly publicKey: string
      readonly relay: ExitRelay
      readonly address: string
      readonly links: readonly ExitLink[]
      readonly handshakeAgeS: number | null
      readonly defaultRoute: "tunnel" | "other"
      readonly dhcp: "active" | "inactive"
    }

export type ExitProbe =
  | { readonly kind: "answered"; readonly ip: string; readonly mullvad: boolean }
  | { readonly kind: "unreachable"; readonly reason: string }

export interface LinkBridge {
  readonly slot: number
  readonly mac: string
}

export interface HostQuestion {
  readonly addresses: readonly string[]
  readonly bridges: readonly LinkBridge[]
}

export interface HostProbe {
  readonly asked: readonly string[]
  readonly answered: readonly string[]
  readonly passed: readonly ("input" | "forward")[]
}

export interface BotView {
  readonly exit: ExitProbe
  readonly ipv6: "open" | "closed"
  readonly reached: readonly string[]
}

export interface ExitGateway {
  status(signal: AbortSignal): Promise<GatewayStatus>
  apply(setup: GatewaySetup, signal: AbortSignal): Promise<GatewayStatus>
  setLinks(links: ExitLinks, signal: AbortSignal): Promise<GatewayStatus>
  lock(signal: AbortSignal): Promise<GatewayStatus>
  probeExit(signal: AbortSignal): Promise<ExitProbe>
  probeHost(question: HostQuestion, signal: AbortSignal): Promise<HostProbe>
}

export interface CommandAnswer {
  readonly code: number
  readonly stdout: string
  readonly stderr: string
}

export type RunInGateway = (
  argv: readonly string[],
  stdin: Uint8Array,
  signal: AbortSignal,
) => Promise<CommandAnswer>

export const EXIT_CHECK_URL = "https://am.i.mullvad.net/json"
