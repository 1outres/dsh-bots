import { derive, type Observable } from "../observable"
import type { TimelinesHub } from "./model"
import type { TimelineState } from "./state"

const EMPTY: ReadonlySet<string> = new Set()

export function seenRequestIdsOf(state: TimelineState): ReadonlySet<string> {
  if (state.status !== "ready") return EMPTY
  const ids = new Set<string>()
  for (const item of state.items) {
    if (item.kind === "person" && item.requestId !== undefined) ids.add(item.requestId)
  }
  for (const pending of state.pending) {
    if (pending.requestId !== undefined) ids.add(pending.requestId)
  }
  return ids.size === 0 ? EMPTY : ids
}

const sameSet = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean =>
  a.size === b.size && [...a].every((value) => b.has(value))

export function createSeenRequestIds(
  timelines: TimelinesHub,
): (botId: string) => Observable<ReadonlySet<string>> {
  const seen = new Map<string, Observable<ReadonlySet<string>>>()
  return (botId) => {
    const existing = seen.get(botId)
    if (existing !== undefined) return existing
    const observable = derive([timelines.feed(botId)], seenRequestIdsOf, sameSet)
    seen.set(botId, observable)
    return observable
  }
}
