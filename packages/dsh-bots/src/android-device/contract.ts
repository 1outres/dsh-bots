import type { ConnectorJson } from "@loutres/dsh-connectors/contract"

export const DEVICE_STATES = ["stopped", "booting", "running"] as const
export const KEYS = [
  "back",
  "home",
  "recents",
  "enter",
  "tab",
  "escape",
  "backspace",
  "delete",
  "up",
  "down",
  "left",
  "right",
  "page_up",
  "page_down",
  "move_home",
  "move_end",
  "menu",
  "volume_up",
  "volume_down",
  "wake",
] as const
export const TYPED_TEXT_LIMITS = { characters: 2_000, lineBreaks: 50, keyed: 100 } as const
export const CLIPBOARD_LIMITS = { read: 20_000, set: 100_000 } as const
export const TYPING_WAYS = ["field", "keys"] as const
export const INPUT_NOTES = ["not_confirmed", "clipboard_cleared", "spacing_changed"] as const
export const ELEMENT_ID = /^[0-9a-f]{6}-[0-9]{1,9}:[0-9]{1,9}$/

export type DeviceState = (typeof DEVICE_STATES)[number]
export type DeviceKey = (typeof KEYS)[number]
export type TypingWay = (typeof TYPING_WAYS)[number]
export type InputNote = (typeof INPUT_NOTES)[number]
export type Rendering = "text" | "json"

export type ScreenSize = {
  readonly width: number
  readonly height: number
}

export type Foreground = {
  readonly package: string
  readonly activity: string
}

export type DeviceStatus = {
  readonly state: DeviceState
  readonly android?: string
  readonly screen?: ScreenSize
  readonly foreground?: Foreground | null
}

export interface StartProgress {
  readonly state: DeviceState
  readonly started: boolean
}

export interface TreeQuery {
  readonly format: Rendering
  readonly max_nodes: number
  readonly max_depth: number
  readonly max_text: number
  readonly geometry: boolean
}

export interface TreeResult {
  readonly snapshot: number
  readonly nodes: number
  readonly tree: ConnectorJson
}

export interface FindQuery {
  readonly role?: string
  readonly name?: string
  readonly text?: string
  readonly resource_id?: string
  readonly states?: readonly string[]
  readonly limit: number
  readonly format: Rendering
  readonly max_text: number
  readonly geometry: boolean
}

export interface FindResult {
  readonly snapshot: number
  readonly matches: number
  readonly truncated: boolean
  readonly results: ConnectorJson
}

export type DevicePoint = { readonly x: number; readonly y: number } | { readonly element: string }

export interface PressedElement {
  readonly role: string
  readonly label: string
  readonly rect: readonly [x: number, y: number, width: number, height: number]
}

export type DeviceInput = (
  | { readonly kind: "tap"; readonly at: DevicePoint; readonly duration_ms?: number }
  | { readonly kind: "press"; readonly element: PressedElement }
  | {
      readonly kind: "swipe"
      readonly from: DevicePoint
      readonly to: DevicePoint
      readonly duration_ms: number
    }
  | {
      readonly kind: "type"
      readonly text: string
      readonly how: TypingWay
      readonly replace: boolean
    }
  | { readonly kind: "key"; readonly keys: readonly DeviceKey[] }
) & { readonly expect_screen?: ScreenSize }

export interface InputResult {
  readonly foreground: Foreground | null
  readonly point?: { readonly x: number; readonly y: number }
  readonly notes?: readonly InputNote[]
}

export interface ClipboardText {
  readonly text: string
  readonly length: number
}

export type DeviceScreenshot = ScreenSize & {
  readonly format: "png"
  readonly bytes: number
  readonly data: string
}

export type LaunchResult = {
  readonly component: string
  readonly foreground: Foreground | null
}

export interface InstallResult {
  readonly changed: readonly { readonly package: string; readonly version_code: number }[]
}

export interface AndroidDevice {
  status(signal: AbortSignal): Promise<DeviceStatus>
  start(signal: AbortSignal): Promise<StartProgress>
  tree(query: TreeQuery, signal: AbortSignal): Promise<TreeResult>
  find(query: FindQuery, signal: AbortSignal): Promise<FindResult>
  input(input: DeviceInput, signal: AbortSignal): Promise<InputResult>
  screenshot(signal: AbortSignal): Promise<DeviceScreenshot>
  launch(packageName: string, signal: AbortSignal): Promise<LaunchResult>
  install(path: string, signal: AbortSignal): Promise<InstallResult>
  clipboardGet(limit: number, signal: AbortSignal): Promise<ClipboardText>
  clipboardSet(text: string, signal: AbortSignal): Promise<void>
}
