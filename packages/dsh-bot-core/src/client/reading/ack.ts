import type { MainTimelinePosition } from "../../shared/main-view"
import type { BotReadingView } from "../../shared/reading"

export const ACK_DELAY_MS = 400

export interface AckCandidate {
  readonly through: MainTimelinePosition
  readonly revision: number
}

interface Held extends AckCandidate {
  readonly since: number
}

export interface AckState {
  readonly lastManual: boolean | undefined
  readonly suspended: boolean
  readonly held?: Held
  readonly sent?: AckCandidate
}

export const INITIAL_ACK: AckState = { lastManual: undefined, suspended: false }

const samePosition = (left: MainTimelinePosition, right: MainTimelinePosition) =>
  left.sessionId === right.sessionId && left.seq === right.seq

const sameCandidate = (left: AckCandidate, right: AckCandidate) =>
  left.revision === right.revision && samePosition(left.through, right.through)

function advanced(
  current: MainTimelinePosition,
  previous: MainTimelinePosition,
  order: readonly MainTimelinePosition[],
): boolean {
  if (samePosition(current, previous)) return false
  const currentIndex = order.findIndex((position) => samePosition(position, current))
  const previousIndex = order.findIndex((position) => samePosition(position, previous))
  if (currentIndex === -1) return false
  if (previousIndex === -1) return true
  return currentIndex > previousIndex
}

export function observeManual(state: AckState, manual: boolean | undefined): AckState {
  if (manual === undefined || manual === state.lastManual) return state
  const suspended = state.lastManual === false && manual ? true : state.suspended
  return { ...state, lastManual: manual, suspended }
}

export function ownerSent(state: AckState): AckState {
  return state.suspended ? { ...state, suspended: false } : state
}

export interface AckInput {
  readonly candidate: AckCandidate | undefined
  readonly attended: boolean
  readonly order: readonly MainTimelinePosition[]
  readonly now: number
}

export interface AckResult {
  readonly state: AckState
  readonly send?: AckCandidate
  readonly waitMs?: number
}

export function evaluateAck(state: AckState, input: AckInput): AckResult {
  const { candidate } = input
  if (candidate === undefined || !input.attended || state.suspended) {
    return state.held === undefined ? { state } : { state: { ...state, held: undefined } }
  }
  if (
    state.sent !== undefined &&
    state.sent.revision === candidate.revision &&
    !advanced(candidate.through, state.sent.through, input.order)
  ) {
    return { state }
  }
  if (state.held !== undefined && sameCandidate(state.held, candidate)) {
    const elapsed = input.now - state.held.since
    if (elapsed >= ACK_DELAY_MS) return { state: { ...state, sent: candidate }, send: candidate }
    return { state, waitMs: ACK_DELAY_MS - elapsed }
  }
  return { state: { ...state, held: { ...candidate, since: input.now } }, waitMs: ACK_DELAY_MS }
}

export function acknowledgeFailed(state: AckState, candidate: AckCandidate): AckState {
  if (state.sent === undefined || !sameCandidate(state.sent, candidate)) return state
  const { sent: _sent, ...rest } = state
  return rest
}

export interface PositionedItem {
  readonly id: string
  readonly sessionId: string
  readonly seq: number
}

export function seenCandidate(
  reading: BotReadingView,
  loaded: readonly PositionedItem[],
  seenId: string | undefined,
): AckCandidate | undefined {
  if (reading.state !== "ready" || reading.unread === 0 || seenId === undefined) return undefined
  const index = loaded.findIndex((item) => item.id === seenId)
  if (index === -1) return undefined
  const item = loaded[index]
  if (item === undefined) return undefined
  if (reading.first !== undefined) {
    const firstIndex = loaded.findIndex((entry) => entry.id === reading.first?.id)
    if (firstIndex !== -1 && index < firstIndex) return undefined
  }
  return { through: { sessionId: item.sessionId, seq: item.seq }, revision: reading.revision }
}
