import { agentChecks, type Check } from "../../../vm-agent"
import {
  type PhoneInspection,
  type PhoneNetwork,
  SIM_STATES,
  UNUSABLE_CONNECTIONS,
} from "./contract"

const NAME = 200

export const PHONE_TIMEOUT_MS = {
  inspect: 75_000,
  mark: 60_000,
  network: 60_000,
  path: 75_000,
  restrictions: 60_000,
  online: 150_000,
  offline: 75_000,
} as const

export function phoneChecks(agent: string) {
  const { boolean, integer, list, literal, matching, nullable, object, oneOf, text } =
    agentChecks(agent)
  const rawNetwork = object({
    airplane: boolean,
    wifi: boolean,
    ssid: nullable(text(NAME)),
    mobile_data: boolean,
    saved: list(text(NAME), 1_000),
    sim: oneOf(SIM_STATES),
  })
  const network: Check<PhoneNetwork> = (value, path) => {
    const { mobile_data: mobileData, ...rest } = rawNetwork(value, path)
    return { ...rest, mobileData }
  }
  const ready = object({
    connection: literal("ready"),
    model: text(NAME),
    android: text(NAME),
    android_id: matching(/^[0-9a-f]{8,16}$/, 16),
    mark: nullable(text(64)),
    battery: integer(0, 100),
    network,
  })
  const connection = object({ connection: oneOf([...UNUSABLE_CONNECTIONS, "ready"] as const) })
  const inspection: Check<PhoneInspection> = (value, path) => {
    const seen = connection(value, path).connection
    if (seen !== "ready") return { connection: seen }
    const { android_id: androidId, ...rest } = ready(value, path)
    return { ...rest, androidId }
  }
  return {
    inspection,
    marked: (mark: string) => object({ mark: literal(mark) }),
    network: object({ network }),
    path: object({
      mac: nullable(matching(/^[0-9a-f]{2}(?::[0-9a-f]{2}){5}$/, 17)),
      addresses: list(text(64), 100),
      gateway: nullable(text(64)),
    }),
    restrictions: object({ restrictions: list(text(NAME), 1_000) }),
  }
}
