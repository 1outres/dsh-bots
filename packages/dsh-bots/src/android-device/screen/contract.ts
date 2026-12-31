import type { DeviceKey, InputNote, ScreenSize } from "../contract"

export const BLOCKED_REASONS = ["unassigned", "route", "network", "out-of-service"] as const

export type BlockedReason = (typeof BLOCKED_REASONS)[number]

export type StillPicture = {
  readonly mediaType: "image/jpeg"
  readonly data: string
  readonly width: number
  readonly height: number
  readonly secure: boolean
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

export const ELEMENT_STATES = [
  "disabled",
  "checkable",
  "checked",
  "clickable",
  "focused",
  "long-clickable",
  "password",
  "scrollable",
  "selected",
] as const
export const OUTLINE_LIMITS = { elements: 150, role: 500, label: 401 } as const

export type OutlineElement = {
  readonly role: string
  readonly label: string
  readonly states: readonly (typeof ELEMENT_STATES)[number][]
  readonly rect: {
    readonly x: number
    readonly y: number
    readonly width: number
    readonly height: number
  }
}

export type OutlineReading =
  | {
      readonly state: "read"
      readonly elements: readonly OutlineElement[]
      readonly omitted: number
    }
  | { readonly state: "waiting"; readonly problem: string | null }

export type ScreenOutline = {
  readonly elements: readonly OutlineElement[]
  readonly omitted: number
  readonly current: boolean
  readonly problem: string | null
}

export type ScreenPicture = StillPicture & { readonly outline: ScreenOutline | null }

export type StillCapture = ({ readonly state: "running" } & StillPicture) | AbsentScreen

export type StillFrame = {
  readonly type: "still"
  readonly takenAt: number
  readonly ageMs: number
} & ScreenPicture

export type ScreenCapture =
  | ({ readonly state: "running"; readonly takenAt: number } & ScreenPicture)
  | AbsentScreen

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
  | { readonly type: "same"; readonly takenAt: number; readonly ageMs: number }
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

export type NamedElement = Pick<OutlineElement, "role" | "label" | "rect">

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
  | { readonly type: "press"; readonly element: NamedElement; readonly screen: ScreenSize }
  | { readonly type: "key"; readonly key: DeviceKey }
  | { readonly type: "text"; readonly id: number; readonly value: string }
  | { readonly type: "cancelText"; readonly id: number }

export interface StillSource {
  still(signal: AbortSignal): Promise<StillCapture>
}

export interface OutlineSource {
  outline(signal: AbortSignal): Promise<OutlineReading>
}

export interface ScreenSource {
  look(signal: AbortSignal): Promise<ScreenCapture>
}

export interface ScreenFeed {
  watch(signal: AbortSignal): AsyncIterable<ScreenDown>
  nudge(): void
}

export interface ScreenClock {
  now(): number
  later(ms: number, work: () => void): () => void
}
