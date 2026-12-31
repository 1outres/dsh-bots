export interface PhoneSpec {
  readonly id: string
  readonly serial: string
  readonly model: string
  readonly ssid: string
  readonly vlan: number
  readonly mac: string
}

const ID = /^[a-z0-9][a-z0-9-]{0,31}$/
const SERIAL = /^[A-Za-z0-9._:-]{1,64}$/
const MAC = /^[0-9a-f][02468ace](?::[0-9a-f]{2}){5}$/
const encoder = new TextEncoder()

function problemOf(phone: PhoneSpec): string | undefined {
  if (!ID.test(phone.id)) return "its id must have 1 to 32 of a-z, 0-9 and -"
  if (!SERIAL.test(phone.serial)) return "its serial is not an adb serial"
  if (phone.model.trim() === "") return "it needs a model"
  const ssidBytes = encoder.encode(phone.ssid).byteLength
  if (ssidBytes < 1 || ssidBytes > 32) return "its ssid must have 1 to 32 bytes"
  if (!Number.isInteger(phone.vlan) || phone.vlan < 1 || phone.vlan > 4094) {
    return "its vlan must be from 1 to 4094"
  }
  if (phone.mac !== "" && !MAC.test(phone.mac)) {
    return "its mac must be the Wi-Fi MAC of one device in lower case, like 3c:b0:ed:00:00:41"
  }
  return undefined
}

export function checkInventory(phones: readonly PhoneSpec[]): readonly PhoneSpec[] {
  for (const phone of phones) {
    const problem = problemOf(phone)
    if (problem !== undefined) throw new Error(`phone "${phone.id}" in the settings: ${problem}`)
  }
  for (const key of ["id", "serial", "ssid", "vlan", "mac"] as const) {
    const values = phones.map((phone) => phone[key]).filter((value) => value !== "")
    const twice = values.find((value, index) => values.indexOf(value) !== index)
    if (twice !== undefined) {
      throw new Error(`two phones in the settings have the same ${key} "${twice}"`)
    }
  }
  return phones
}
