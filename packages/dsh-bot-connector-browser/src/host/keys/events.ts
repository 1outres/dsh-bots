import { type KeyStroke, MODIFIERS, type Modifier } from "./chords"
import type { KeyDefinition, Layout } from "./layout"

export type KeyEventType = "keyDown" | "rawKeyDown" | "keyUp"

export interface KeyEvent {
  readonly type: KeyEventType
  readonly key: string
  readonly code: string
  readonly keyCode: number
  readonly location: number
  readonly modifiers: number
  readonly text?: string
}

export const MODIFIER_BITS: Readonly<Record<Modifier, number>> = {
  Alt: 1,
  Control: 2,
  Meta: 4,
  Shift: 8,
}

const MODIFIER_CODES: Readonly<Record<Modifier, string>> = {
  Shift: "ShiftLeft",
  Control: "ControlLeft",
  Alt: "AltLeft",
  Meta: "MetaLeft",
}

const OTHER_MODIFIERS = MODIFIER_BITS.Alt | MODIFIER_BITS.Control | MODIFIER_BITS.Meta

function definitionOf(layout: Layout, code: string): KeyDefinition {
  const definition = layout.keys[code]
  if (definition === undefined) throw new Error(`the ${layout.id} layout has no ${code}`)
  return definition
}

function textOf(definition: KeyDefinition, shifted: boolean): string {
  const name = shifted ? (definition.shiftKey as string) : definition.key
  if (name.length === 1) return name
  return definition.text ?? ""
}

export function eventsOfStroke(layout: Layout, stroke: KeyStroke): readonly KeyEvent[] {
  const events: KeyEvent[] = []
  let modifiers = 0
  for (const modifier of MODIFIERS) {
    if (!stroke.modifiers.includes(modifier)) continue
    modifiers |= MODIFIER_BITS[modifier]
    const code = MODIFIER_CODES[modifier]
    const definition = definitionOf(layout, code)
    events.push({
      type: "rawKeyDown",
      key: definition.key,
      code,
      keyCode: definition.keyCode,
      location: definition.location ?? 0,
      modifiers,
      text: "",
    })
  }
  const definition = definitionOf(layout, stroke.code)
  const shifted = stroke.modifiers.includes("Shift") && definition.shiftKey !== undefined
  const key = shifted ? (definition.shiftKey as string) : definition.key
  const keyCode = shifted ? (definition.shiftKeyCode ?? definition.keyCode) : definition.keyCode
  const location = definition.location ?? 0
  const text = (modifiers & OTHER_MODIFIERS) === 0 ? textOf(definition, shifted) : ""
  events.push({
    type: text === "" ? "rawKeyDown" : "keyDown",
    key,
    code: stroke.code,
    keyCode,
    location,
    modifiers,
    text,
  })
  events.push({ type: "keyUp", key, code: stroke.code, keyCode, location, modifiers })
  for (const modifier of [...MODIFIERS].reverse()) {
    if (!stroke.modifiers.includes(modifier)) continue
    modifiers &= ~MODIFIER_BITS[modifier]
    const code = MODIFIER_CODES[modifier]
    const released = definitionOf(layout, code)
    events.push({
      type: "keyUp",
      key: released.key,
      code,
      keyCode: released.keyCode,
      location: released.location ?? 0,
      modifiers,
    })
  }
  return events
}
