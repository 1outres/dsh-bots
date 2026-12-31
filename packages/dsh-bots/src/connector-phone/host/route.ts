import type { BotExitPhones, ExitPhone, PhonePath } from "@loutres/dsh-bot-core"
import type { PhoneGuard } from "../shared/pool"
import type { PhoneAddresses } from "./device/contract"
import type { PhoneSpec } from "./inventory"

export interface PhoneRoutes {
  pathOf(botId: string, spec: PhoneSpec): PhonePath
  check(botId: string, spec: PhoneSpec, signal: AbortSignal): Promise<void>
  attach(botId: string, spec: PhoneSpec, signal: AbortSignal): Promise<void>
  attached(phoneId: string): boolean
  detach(phoneId: string): Promise<void>
}

export type OpenPath = Extract<PhonePath, { readonly kind: "open" }>

const ADVISED_RESTRICTIONS = [
  "no_add_user",
  "no_add_wifi_config",
  "no_config_mobile_networks",
  "no_config_tethering",
  "no_config_wifi",
  "no_user_switch",
  "no_wifi_direct",
] as const
const NO_MAC = "the settings name no mac for this phone; the VPN exit lets only a known MAC through"

const phoneOf = ({ id: phoneId, vlan, mac }: PhoneSpec): ExitPhone => ({ phoneId, vlan, mac })

export function phoneRoutes(phones: BotExitPhones): PhoneRoutes {
  const onExit = (botId: string, spec: PhoneSpec): boolean => {
    if (phones.path(botId, phoneOf(spec)).kind === "direct") return false
    if (spec.mac === "") throw new Error(NO_MAC)
    return true
  }
  return {
    pathOf(botId, spec) {
      const path = phones.path(botId, phoneOf(spec))
      return path.kind !== "direct" && spec.mac === "" ? { kind: "closed", reason: NO_MAC } : path
    },
    async check(botId, spec, signal) {
      if (onExit(botId, spec)) await phones.check(botId, phoneOf(spec), signal)
    },
    async attach(botId, spec, signal) {
      if (onExit(botId, spec)) await phones.attach(botId, phoneOf(spec), signal)
    },
    attached: (phoneId) => phones.attached(phoneId),
    detach: (phoneId) => phones.detach(phoneId),
  }
}

export function guardOf(found: readonly string[]): PhoneGuard | null {
  const names = ADVISED_RESTRICTIONS.filter((name) => !found.includes(name))
  return names.length === 0 ? null : { kind: "missing", names }
}

export function addressProblem(
  { mac, addresses, gateway }: PhoneAddresses,
  path: OpenPath,
  spec: PhoneSpec,
): string | null {
  if (mac !== null && mac !== spec.mac) {
    return `the phone uses the MAC ${mac}, but the settings name ${spec.mac}; let it use its own MAC for "${spec.ssid}" and put that in the settings`
  }
  if (gateway === null) {
    return `the phone got no address from the VPN exit; VLAN ${spec.vlan} does not reach dshp-${spec.vlan} on the VM host, or the phone uses another MAC than ${spec.mac}`
  }
  const strange = addresses.filter((address) => address !== path.address)
  if (strange.length > 0) {
    return `the phone has the address ${strange.join(", ")}, which is not from the VPN exit; VLAN ${spec.vlan} has another router`
  }
  if (gateway !== path.gateway) {
    return `the phone sends through ${gateway}, not through the VPN exit's ${path.gateway}; VLAN ${spec.vlan} has another router`
  }
  return addresses.length === 0 ? "the phone did not report its address" : null
}
