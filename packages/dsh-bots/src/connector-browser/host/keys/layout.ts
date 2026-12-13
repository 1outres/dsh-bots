export const LAYOUT_IDS = ["us", "jis"] as const

export type LayoutId = (typeof LAYOUT_IDS)[number]

export type KeyLocation = 0 | 1 | 2 | 3

export interface KeyDefinition {
  readonly key: string
  readonly keyCode: number
  readonly location?: KeyLocation
  readonly shiftKey?: string
  readonly shiftKeyCode?: number
  readonly text?: string
}

export interface Layout {
  readonly id: LayoutId
  readonly keys: Readonly<Record<string, KeyDefinition>>
  readonly preferredCodeForCharacter: Readonly<Record<string, string>>
}
