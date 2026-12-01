import { botSessionIds } from "../shared/bots"
import { derive, type Observable } from "./observable"
import { type BotsState, snapshotOf } from "./session-classification"

const NONE: ReadonlySet<string> = new Set()

export function hiddenSessionIds(state: BotsState): ReadonlySet<string> {
  const snapshot = snapshotOf(state)
  return snapshot === undefined ? NONE : botSessionIds(snapshot)
}

export function sameSessionIds(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) return false
  for (const id of a) {
    if (!b.has(id)) return false
  }
  return true
}

export function hiddenSessions(bots: Observable<BotsState>): Observable<ReadonlySet<string>> {
  return derive([bots], hiddenSessionIds, sameSessionIds)
}
