import type {
  MainPendingMessage,
  MainRunningTurn,
  MainTimelineCursor,
  MainTimelineFrame,
  MainTimelineItem,
  MainTimelinePage,
} from "../../shared/main-view"

export type EarlierState =
  | { readonly kind: "none" }
  | { readonly kind: "more"; readonly cursor: MainTimelineCursor }
  | { readonly kind: "loading"; readonly cursor: MainTimelineCursor }
  | { readonly kind: "failed"; readonly cursor: MainTimelineCursor }

export type TimelineState =
  | { readonly status: "loading" }
  | {
      readonly status: "ready"
      readonly mainSessionId: string
      readonly items: readonly MainTimelineItem[]
      readonly earlier: EarlierState
      readonly running?: MainRunningTurn
      readonly pending: readonly MainPendingMessage[]
      readonly reconnecting: boolean
      readonly reconnects: number
    }
  | { readonly status: "failed"; readonly message: string }

export type ReadyTimeline = Extract<TimelineState, { readonly status: "ready" }>

export const LOADING_TIMELINE: TimelineState = { status: "loading" }

const earlierOf = (cursor: MainTimelineCursor | undefined): EarlierState =>
  cursor === undefined ? { kind: "none" } : { kind: "more", cursor }

const sameCursor = (a: MainTimelineCursor, b: MainTimelineCursor) =>
  a.sessionId === b.sessionId && a.seq === b.seq

function olderThanStart(item: MainTimelineItem, next: readonly MainTimelineItem[]): boolean {
  if (next.length === 0) return true
  const same = next.filter((candidate) => candidate.sessionId === item.sessionId)
  if (same.length === 0) return true
  const first = Math.min(...same.map((candidate) => candidate.seq))
  return item.seq < first
}

function mergeStartItems(
  previous: readonly MainTimelineItem[],
  next: readonly MainTimelineItem[],
): readonly MainTimelineItem[] {
  const nextIds = new Set(next.map((item) => item.id))
  const kept = previous.filter((item) => !nextIds.has(item.id) && olderThanStart(item, next))
  return [...kept, ...next]
}

export function resumeCursor(state: TimelineState): MainTimelineCursor | undefined {
  if (state.status !== "ready") return undefined
  const last = state.items.at(-1)
  return last === undefined ? undefined : { sessionId: last.sessionId, seq: last.seq }
}

export function applyFrame(state: TimelineState, frame: MainTimelineFrame): TimelineState {
  if (frame.kind === "resume") {
    if (state.status !== "ready") return state
    const updated = new Map(frame.updated.map((item) => [item.id, item]))
    const current =
      updated.size === 0 ? state.items : state.items.map((item) => updated.get(item.id) ?? item)
    const known = new Set(current.map((item) => item.id))
    const added = frame.items.filter((item) => !known.has(item.id))
    const { running: _, ...rest } = state
    return {
      ...rest,
      mainSessionId: frame.mainSessionId,
      items: added.length === 0 ? current : [...current, ...added],
      ...(frame.running === undefined ? {} : { running: frame.running }),
      pending: frame.pending,
      reconnecting: false,
      reconnects: state.reconnecting ? state.reconnects + 1 : state.reconnects,
    }
  }
  if (frame.kind === "start" || state.status !== "ready") {
    const previous = state.status === "ready" ? state : undefined
    const keepEarlier =
      previous !== undefined && (previous.items.length > 0 || previous.earlier.kind !== "none")
    const earlier =
      keepEarlier && previous !== undefined
        ? previous.earlier
        : earlierOf(frame.kind === "start" ? frame.earlier : undefined)
    return {
      status: "ready",
      mainSessionId: frame.mainSessionId,
      items: previous === undefined ? frame.items : mergeStartItems(previous.items, frame.items),
      earlier,
      ...(frame.running === undefined ? {} : { running: frame.running }),
      pending: frame.pending,
      reconnecting: false,
      reconnects:
        previous === undefined
          ? 0
          : previous.reconnecting
            ? previous.reconnects + 1
            : previous.reconnects,
    }
  }
  const known = new Set(state.items.map((item) => item.id))
  const added = frame.items.filter((item) => !known.has(item.id))
  const updated = new Map(frame.updated.map((item) => [item.id, item]))
  const current =
    updated.size === 0 ? state.items : state.items.map((item) => updated.get(item.id) ?? item)
  const { running: _, ...rest } = state
  return {
    ...rest,
    mainSessionId: frame.mainSessionId,
    items: added.length === 0 ? current : [...current, ...added],
    ...(frame.running === undefined ? {} : { running: frame.running }),
    pending: frame.pending,
    reconnecting: false,
    reconnects: state.reconnects,
  }
}

export function streamLost(state: TimelineState, message: string | undefined): TimelineState {
  if (state.status === "ready") return { ...state, reconnecting: true }
  return message === undefined ? state : { status: "failed", message }
}

export function earlierCursor(state: TimelineState): MainTimelineCursor | undefined {
  if (state.status !== "ready") return undefined
  const { earlier } = state
  return earlier.kind === "more" || earlier.kind === "failed" ? earlier.cursor : undefined
}

export function pageLoading(state: TimelineState, cursor: MainTimelineCursor): TimelineState {
  if (state.status !== "ready" || earlierCursor(state) === undefined) return state
  return { ...state, earlier: { kind: "loading", cursor } }
}

export function pageLoaded(
  state: TimelineState,
  cursor: MainTimelineCursor,
  page: MainTimelinePage,
): TimelineState {
  if (state.status !== "ready" || state.earlier.kind !== "loading") return state
  if (!sameCursor(state.earlier.cursor, cursor)) return state
  const known = new Set(state.items.map((item) => item.id))
  return {
    ...state,
    items: [...page.items.filter((item) => !known.has(item.id)), ...state.items],
    earlier: earlierOf(page.earlier),
  }
}

export function pageFailed(state: TimelineState, cursor: MainTimelineCursor): TimelineState {
  if (state.status !== "ready" || state.earlier.kind !== "loading") return state
  if (!sameCursor(state.earlier.cursor, cursor)) return state
  return { ...state, earlier: { kind: "failed", cursor } }
}
