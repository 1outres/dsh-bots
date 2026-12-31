import type { ExitLinkRecord } from "@loutres/dsh-bot-core"
import type { IncusDevice, IncusInstance, InstanceUpdate } from "../backend/incus/client"
import { NIC_DEVICE } from "../backend/incus/devices"

export const EXIT_TAG = "user.dsh-bot.exit"
export const GATEWAY_TAG = "user.dsh-exit.id"
export const GATEWAY_KEY_TAG = "user.dsh-exit.public-key"
export const GATEWAY_LEAVING_TAG = "user.dsh-exit.leaving"
export const AUTOSTART = "boot.autostart"

const ISOLATED = {
  "security.port_isolation": "true",
  "security.mac_filtering": "true",
  "security.ipv6_filtering": "true",
} as const

export const botExitNic = (network: string): IncusDevice => ({
  type: "nic",
  name: NIC_DEVICE,
  network,
  ...ISOLATED,
})

export const gatewayTags = (
  exitId: string,
  publicKey: string,
): Readonly<Record<string, string>> => ({
  [GATEWAY_TAG]: exitId,
  [GATEWAY_KEY_TAG]: publicKey,
})

export const gatewayNameOf = (exitId: string) => `dsh-exit-${exitId}`

export const relayAclOf = (exitId: string) => `dsh-exit-${exitId}`

export interface GatewayWiring {
  readonly exitId: string
  readonly uplink: string
  readonly links: readonly ExitLinkRecord[]
}

const linkNic = ({ network, slot }: ExitLinkRecord): readonly [string, IncusDevice] => [
  `lan${slot}`,
  {
    type: "nic",
    name: `lan${slot}`,
    network,
    "security.mac_filtering": "true",
    "security.ipv6_filtering": "true",
  },
]

export const gatewayNics = ({
  exitId,
  uplink,
  links,
}: GatewayWiring): Readonly<Record<string, IncusDevice>> => ({
  wan: {
    type: "nic",
    name: "wan",
    network: uplink,
    ...ISOLATED,
    "security.ipv4_filtering": "true",
    "security.acls": relayAclOf(exitId),
    "security.acls.default.egress.action": "drop",
    "security.acls.default.ingress.action": "drop",
  },
  ...Object.fromEntries(links.map(linkNic)),
})

export const autostart = (on: boolean) => ({
  config: { [AUTOSTART]: on ? "true" : "false" },
})

export interface Wiring {
  readonly exitId: string | null
  readonly nic: IncusDevice
}

export const rewired = ({ exitId, nic }: Wiring): InstanceUpdate => ({
  config: { [EXIT_TAG]: exitId ?? "", ...autostart(false).config },
  devices: { [NIC_DEVICE]: nic },
})

export function effectiveDevices(instance: IncusInstance): Readonly<Record<string, IncusDevice>> {
  const devices = instance.expanded_devices
  if (devices === undefined) {
    throw new Error(`Incus did not report the expanded devices of "${instance.name}"`)
  }
  return Object.fromEntries(Object.entries(devices).filter(([, device]) => device.type === "nic"))
}

export const effectiveNics = (instance: IncusInstance): readonly IncusDevice[] =>
  Object.values(effectiveDevices(instance))

export const networkOf = (nic: IncusDevice): string | undefined => nic.network ?? nic.parent
