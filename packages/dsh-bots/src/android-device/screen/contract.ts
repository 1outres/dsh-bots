import type { ScreenSize } from "../contract"

export const BLOCKED_REASONS = [
  "unassigned",
  "route",
  "network",
  "out-of-service",
  "pillow",
] as const

export type BlockedReason = (typeof BLOCKED_REASONS)[number]

export type StillPicture = {
  readonly mediaType: "image/jpeg"
  readonly data: string
  readonly width: number
  readonly height: number
  readonly screen: ScreenSize
}

export type AbsentScreen =
  | { readonly state: "stopped" }
  | { readonly state: "booting" }
  | {
      readonly state: "blocked"
      readonly reason: BlockedReason
      readonly detail: string | null
    }

export type StillCapture = ({ readonly state: "running" } & StillPicture) | AbsentScreen

export type StillFrame = {
  readonly type: "still"
  readonly takenAt: number
} & StillPicture

export type ScreenFrame = StillFrame

export type ScreenDown =
  | ScreenFrame
  | { readonly type: "same"; readonly takenAt: number }
  | ({ readonly type: "absent" } & AbsentScreen)
  | { readonly type: "trouble"; readonly message: string; readonly retryInMs: number }

export interface StillSource {
  still(signal: AbortSignal): Promise<StillCapture>
}

export interface ScreenFeed {
  watch(signal: AbortSignal): AsyncIterable<ScreenDown>
  nudge(): void
}

export interface ScreenClock {
  now(): number
  later(ms: number, work: () => void): () => void
}
