import { characterKeys } from "./characters"
import type { KeyStroke } from "./chords"
import type { Layout } from "./layout"

export type TextStrokes =
  | { readonly kind: "typed"; readonly strokes: readonly KeyStroke[] }
  | { readonly kind: "unknown"; readonly characters: readonly string[] }

const SPECIAL_KEYS: Readonly<Record<string, string>> = { "\n": "Enter", "\t": "Tab" }

export function strokesOfText(layout: Layout, text: string): TextStrokes {
  const keys = characterKeys(layout)
  const strokes: KeyStroke[] = []
  const unknown: string[] = []
  for (const character of text) {
    const special = SPECIAL_KEYS[character]
    if (special !== undefined) {
      if (layout.keys[special] === undefined) {
        throw new Error(`the ${layout.id} layout has no ${special}`)
      }
      strokes.push({ code: special, modifiers: [] })
      continue
    }
    const key = keys.get(character)
    if (key === undefined) {
      if (!unknown.includes(character)) unknown.push(character)
      continue
    }
    strokes.push({ code: key.code, modifiers: key.shift ? ["Shift"] : [] })
  }
  return unknown.length > 0 ? { kind: "unknown", characters: unknown } : { kind: "typed", strokes }
}
