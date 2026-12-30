import type { PhoneNetwork } from "./device/contract"
import type { PhoneSpec } from "./inventory"

export const isClosed = (network: PhoneNetwork) => network.airplane && !network.wifi

export function detourProblem(network: PhoneNetwork, { ssid }: PhoneSpec): string | null {
  if (network.sim !== "none") {
    const why =
      network.sim === "present" ? "has a SIM or eSIM" : "does not say whether it has a SIM"
    return `the phone ${why}, and mobile data would go around its network; remove every SIM and eSIM`
  }
  if (network.saved.length !== 1 || network.saved[0] !== ssid) {
    const saved = network.saved.length === 0 ? "none" : network.saved.join(", ")
    return `the phone must have saved the Wi-Fi network "${ssid}" and no other; it has: ${saved}`
  }
  return null
}

export function networkProblem(network: PhoneNetwork, spec: PhoneSpec): string | null {
  const detour = detourProblem(network, spec)
  if (detour !== null) return detour
  if (network.airplane) return "it is in airplane mode"
  if (network.mobileData) return "its mobile data is on"
  if (network.ssid === spec.ssid) return null
  return network.ssid === null ? "it is on no Wi-Fi network" : `it is on "${network.ssid}"`
}
