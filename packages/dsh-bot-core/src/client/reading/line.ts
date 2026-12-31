import type { BotReadingView, BotUnreadStart } from "../../shared/reading"

export interface LineState {
  readonly shown: boolean
  readonly anchor?: BotUnreadStart
  readonly read: boolean
}

export const NO_LINE: LineState = { shown: false, read: false }

export type LineAnchor = { readonly kind: "item"; readonly id: string } | { readonly kind: "start" }

export function initialLine(reading: BotReadingView): LineState {
  if (reading.state !== "ready" || reading.unread === 0 || reading.first === undefined)
    return NO_LINE
  return { shown: true, anchor: reading.first, read: false }
}

export function updateLine(
  state: LineState,
  reading: BotReadingView,
  ownSent: boolean,
  watching: boolean,
): LineState {
  if (ownSent) {
    return state.anchor === undefined ? NO_LINE : { shown: false, anchor: state.anchor, read: true }
  }
  if (reading.state !== "ready") return state
  if (reading.unread === 0) {
    if (state.read || (!state.shown && state.anchor === undefined)) return state
    return { ...state, read: true }
  }
  if (reading.first === undefined) return state
  if (!state.shown) {
    if (state.read && state.anchor !== undefined && state.anchor.id === reading.first.id)
      return state
    if (watching) return state
    return { shown: true, anchor: reading.first, read: false }
  }
  if (state.read) return { shown: true, anchor: reading.first, read: false }
  return state
}

export function lineAnchor(line: LineState, itemIds: readonly string[]): LineAnchor | undefined {
  if (!line.shown || line.anchor === undefined) return undefined
  return itemIds.includes(line.anchor.id) ? { kind: "item", id: line.anchor.id } : { kind: "start" }
}
