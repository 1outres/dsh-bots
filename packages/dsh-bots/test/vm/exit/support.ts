import type { ExitRecord } from "@loutres/dsh-bot-core"
import type {
  ByteChannel,
  IncusDevice,
  IncusInstance,
} from "../../../src/vm/host/backend/incus/client"

export const PRIVATE_KEY = "dwdtCnMYpX08FsFyUbJmRd9ML4frwJkqsXf7pR25LCo="
export const PUBLIC_KEY = "hSDwCYkwp1R0i33ctD73Wg2/Og0mOBr066SpjqqbTmo="
export const RELAY_KEY = "3p7bfXt9wbTTW2HC7OQ1Nz+DQ8hbeGdNrfx+FG+IK08="

export const TUNNEL_TEXT = `[Interface]
# Device: Happy Cat
PrivateKey = ${PRIVATE_KEY}
Address = 10.64.1.2/32,fc00:bbbb:bbbb:bb01::1:101/128
DNS = 10.64.0.1

[Peer]
PublicKey = ${RELAY_KEY}
AllowedIPs = 0.0.0.0/0,::0/0
Endpoint = 192.0.2.1:51820
`

export const exitRecord = (change: Partial<ExitRecord> = {}): ExitRecord => ({
  label: "Tokyo",
  publicKey: PUBLIC_KEY,
  address: "10.64.1.2",
  relay: { address: "192.0.2.1", port: 51820, publicKey: RELAY_KEY },
  links: [],
  quarantine: null,
  abandoned: [],
  createdAt: 5,
  ...change,
})

export const linkOf = (botId: string, slot: number) => ({ botId, network: `dshx-${slot}`, slot })

export const DIRECT_NIC: IncusDevice = {
  type: "nic",
  name: "eth0",
  network: "dsh-bots",
  "security.port_isolation": "true",
  "security.mac_filtering": "true",
  "security.ipv4_filtering": "true",
}

export const instance = (change: Partial<IncusInstance> = {}): IncusInstance => {
  const devices = change.devices ?? { eth0: DIRECT_NIC }
  return {
    name: "dsh-bot-a1",
    status: "Running",
    config: {},
    devices,
    expanded_devices: devices,
    ...change,
  }
}

export function channelOf(incoming: readonly string[] = []) {
  const written: string[] = []
  let ended = false
  const channel: ByteChannel = {
    async *[Symbol.asyncIterator]() {
      for (const text of incoming) yield new TextEncoder().encode(text)
    },
    write: async (data) => {
      written.push(new TextDecoder().decode(data))
    },
    end: async () => {
      ended = true
    },
    destroy: () => {},
  }
  return { channel, written, ended: () => ended }
}
