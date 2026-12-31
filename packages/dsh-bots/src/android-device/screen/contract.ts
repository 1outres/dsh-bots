import type { DeviceKey, InputNote, ScreenSize } from "../contract"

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

export const SCREEN_HOLDERS = ["agent", "stopping", "self", "returning", "other"] as const

export type ScreenHolder = (typeof SCREEN_HOLDERS)[number]

export type ScreenRequest = {
  readonly id: string
  readonly reason: string
  readonly since: number
}

export type ScreenDown =
  | ScreenFrame
  | { readonly type: "same"; readonly takenAt: number }
  | ({ readonly type: "absent" } & AbsentScreen)
  | { readonly type: "trouble"; readonly message: string; readonly retryInMs: number }
  | {
      readonly type: "control"
      readonly holder: ScreenHolder
      readonly request: ScreenRequest | null
    }
  | { readonly type: "refused"; readonly code: string; readonly message: string }
  | { readonly type: "typed"; readonly id: number; readonly notes: readonly InputNote[] }
  | {
      readonly type: "not-typed"
      readonly id: number
      readonly code: string
      readonly message: string
    }

export type PictureSize = {
  readonly width: number
  readonly height: number
  readonly screen: ScreenSize
}

export type PicturePoint = { readonly x: number; readonly y: number }

export type ScreenUp =
  | { readonly type: "take" }
  | { readonly type: "release" }
  | { readonly type: "decline" }
  | { readonly type: "start" }
  | {
      readonly type: "tap"
      readonly x: number
      readonly y: number
      readonly durationMs: number | null
      readonly picture: PictureSize
    }
  | {
      readonly type: "swipe"
      readonly from: PicturePoint
      readonly to: PicturePoint
      readonly durationMs: number
      readonly picture: PictureSize
    }
  | { readonly type: "key"; readonly key: DeviceKey }
  | { readonly type: "text"; readonly id: number; readonly value: string }
  | { readonly type: "cancelText"; readonly id: number }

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
