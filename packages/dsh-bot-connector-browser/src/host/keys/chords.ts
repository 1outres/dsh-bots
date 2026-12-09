import type { Layout } from "./layout"

export const MODIFIERS = ["Shift", "Control", "Alt", "Meta"] as const

export type Modifier = (typeof MODIFIERS)[number]

export interface KeyStroke {
  readonly code: string
  readonly modifiers: readonly Modifier[]
}

const isModifier = (value: string): value is Modifier =>
  (MODIFIERS as readonly string[]).includes(value)

export function parseKeyStroke(layout: Layout, value: string): KeyStroke {
  const parts = value.split("+")
  const code = parts.pop() ?? ""
  if (code === "") {
    throw new Error(`"${value}" has no key: write (modifier+)*code, like "Shift+IntlRo"`)
  }
  if (isModifier(code)) {
    throw new Error(`"${code}" is a modifier, not a key on its own`)
  }
  const modifiers: Modifier[] = []
  for (const part of parts) {
    if (!isModifier(part)) {
      throw new Error(`"${part}" in "${value}" is not a modifier; use Shift, Control, Alt or Meta`)
    }
    if (modifiers.includes(part)) throw new Error(`"${part}" appears twice in "${value}"`)
    modifiers.push(part)
  }
  if (layout.keys[code] === undefined) {
    throw new Error(
      value === code
        ? `"${code}" is not a key of the ${layout.id} layout`
        : `"${value}": "${code}" is not a key of the ${layout.id} layout`,
    )
  }
  return { code, modifiers: MODIFIERS.filter((modifier) => modifiers.includes(modifier)) }
}

export function parseKeyStrokes(layout: Layout, values: readonly string[]): readonly KeyStroke[] {
  return values.map((value) => parseKeyStroke(layout, value))
}
