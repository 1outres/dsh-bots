import type { MainTimelinePosition } from "../../shared/main-view"
import type { BotReadingRecord, ReadingMark } from "./domain"

export type ReadingCursor =
  | { readonly kind: "start" }
  | { readonly kind: "position"; readonly sessionId: string; readonly seq: number }

export interface ReadingState {
  readonly read: ReadingCursor
  readonly asOf: ReadingCursor
  readonly revision: number
  readonly manual: boolean
  readonly updatedAt: number
}

export interface TimedPosition extends MainTimelinePosition {
  readonly at: number
}

export const cursorOfMark = (
  mark: ReadingMark,
): { readonly cursor: ReadingCursor; readonly time?: number } =>
  mark.kind === "time" ? { cursor: { kind: "start" }, time: mark.at } : { cursor: mark }

export const isAfter = (
  position: MainTimelinePosition,
  cursor: ReadingCursor,
  mains: readonly string[],
): boolean => {
  if (cursor.kind === "start") return true
  const itemIndex = mains.indexOf(position.sessionId)
  if (itemIndex === -1) return false
  const cursorIndex = mains.indexOf(cursor.sessionId)
  if (cursorIndex === -1) return true
  return itemIndex > cursorIndex || (itemIndex === cursorIndex && position.seq > cursor.seq)
}

export const laterThan = (
  cursor: ReadingCursor,
  position: MainTimelinePosition,
  mains: readonly string[],
): ReadingCursor =>
  isAfter(position, cursor, mains)
    ? { kind: "position", sessionId: position.sessionId, seq: position.seq }
    : cursor

export const advanceRead = (
  state: ReadingState,
  through: MainTimelinePosition,
  mains: readonly string[],
  now: number,
): ReadingState | undefined => {
  if (!isAfter(through, state.read, mains)) return undefined
  const read: ReadingCursor = { kind: "position", sessionId: through.sessionId, seq: through.seq }
  return {
    ...state,
    read,
    asOf: laterThan(state.asOf, through, mains),
    manual: false,
    updatedAt: now,
  }
}

export const advanceByOwner = (
  state: ReadingState,
  position: MainTimelinePosition,
  mains: readonly string[],
  now: number,
): ReadingState | undefined => {
  if (!isAfter(position, state.asOf, mains)) return undefined
  const next: ReadingCursor = {
    kind: "position",
    sessionId: position.sessionId,
    seq: position.seq,
  }
  return {
    ...state,
    read: isAfter(position, state.read, mains) ? next : state.read,
    asOf: next,
    manual: false,
    updatedAt: now,
  }
}

export const advanceByOwners = (
  state: ReadingState,
  owners: readonly TimedPosition[],
  mains: readonly string[],
  asOfTime: number | undefined,
  now: number,
): ReadingState | undefined => {
  let current = state
  let changed = false
  for (const owner of owners) {
    if (asOfTime !== undefined && owner.at <= asOfTime) continue
    const next = advanceByOwner(current, owner, mains, now)
    if (next !== undefined) {
      current = next
      changed = true
    }
  }
  return changed ? current : undefined
}

export const resolveTimeMark = (
  time: number,
  timeline: readonly TimedPosition[],
  fallbackSessionId: string,
): ReadingCursor => {
  let found: TimedPosition | undefined
  for (const item of timeline) {
    if (item.at <= time) found = item
  }
  return found === undefined
    ? { kind: "position", sessionId: fallbackSessionId, seq: 0 }
    : { kind: "position", sessionId: found.sessionId, seq: found.seq }
}

export const markReadState = (
  state: ReadingState,
  last: MainTimelinePosition | undefined,
  mains: readonly string[],
  now: number,
): ReadingState | undefined => {
  if (last === undefined || !isAfter(last, state.read, mains)) return undefined
  const read: ReadingCursor = { kind: "position", sessionId: last.sessionId, seq: last.seq }
  return { ...state, read, asOf: read, manual: false, updatedAt: now }
}

export const markUnreadState = (
  state: ReadingState,
  target: MainTimelinePosition,
  tail: MainTimelinePosition,
  now: number,
): ReadingState => ({
  read: { kind: "position", sessionId: target.sessionId, seq: target.seq - 1 },
  asOf: { kind: "position", sessionId: tail.sessionId, seq: tail.seq },
  revision: state.revision + 1,
  manual: true,
  updatedAt: now,
})

const sameMark = (left: ReadingMark, right: ReadingMark): boolean => {
  if (left.kind !== right.kind) return false
  if (left.kind === "time" && right.kind === "time") return left.at === right.at
  if (left.kind === "position" && right.kind === "position") {
    return left.sessionId === right.sessionId && left.seq === right.seq
  }
  return true
}

export const sameReadingRecord = (left: BotReadingRecord, right: BotReadingRecord): boolean =>
  left.revision === right.revision &&
  left.manual === right.manual &&
  left.updatedAt === right.updatedAt &&
  sameMark(left.read, right.read) &&
  sameMark(left.asOf, right.asOf)
