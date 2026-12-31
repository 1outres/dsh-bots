import type {
  AndroidDevice,
  Interrupter,
  OutlineSource,
  StillSource,
} from "../../../android-device"

export const UNUSABLE_CONNECTIONS = ["absent", "unauthorized", "offline", "booting"] as const

export const SIM_STATES = ["none", "present", "unknown"] as const

export interface PhoneNetwork {
  readonly airplane: boolean
  readonly wifi: boolean
  readonly ssid: string | null
  readonly mobileData: boolean
  readonly saved: readonly string[]
  readonly sim: (typeof SIM_STATES)[number]
}

export interface PhoneAddresses {
  readonly mac: string | null
  readonly addresses: readonly string[]
  readonly gateway: string | null
}

export interface ReadyPhone {
  readonly connection: "ready"
  readonly model: string
  readonly android: string
  readonly androidId: string
  readonly mark: string | null
  readonly battery: number
  readonly network: PhoneNetwork
}

export type PhoneInspection =
  | { readonly connection: (typeof UNUSABLE_CONNECTIONS)[number] }
  | ReadyPhone

export interface PhoneDevice extends AndroidDevice, StillSource, OutlineSource, Interrupter {
  inspect(signal: AbortSignal): Promise<PhoneInspection>
  network(signal: AbortSignal): Promise<PhoneNetwork>
  path(signal: AbortSignal): Promise<PhoneAddresses>
  restrictions(signal: AbortSignal): Promise<readonly string[]>
  mark(mark: string, signal: AbortSignal): Promise<void>
  online(ssid: string, signal: AbortSignal): Promise<PhoneNetwork>
  offline(signal: AbortSignal): Promise<PhoneNetwork>
}

export interface PhoneConnection {
  readonly device: PhoneDevice
  readonly epoch: string
  stop(): void
}

export type PhoneRole = "control" | "operate"

export interface PhoneConnections {
  of(phoneId: string, serial: string, role: PhoneRole): PhoneConnection
}
