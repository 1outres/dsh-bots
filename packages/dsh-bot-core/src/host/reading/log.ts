import type { MainMessageAuthor } from "../../shared/main-view"
import type { LoggedEvent } from "../conversations/history"
import { emptyFold, foldEvent, pendingOf, type TimelineFold } from "../main-view/timeline"
import { addFolded, emptyReadingItems, type ReadingItems } from "./count"
import type { TimedPosition } from "./record"

export interface ReadingLog {
  readonly fold: TimelineFold
  readonly cursor: number
  readonly splices: ReadonlyMap<string, number>
  readonly items: ReadingItems
}

export interface LogStep {
  readonly log: ReadingLog
  readonly owners: readonly TimedPosition[]
  readonly timeline: readonly TimedPosition[]
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null

const stringOf = (value: unknown): string | undefined =>
  typeof value === "string" ? value : undefined

const isOwnerAuthor = (author: MainMessageAuthor): boolean =>
  author.kind === "web" || (author.kind === "channel" && author.owner)

function insertedUserIds(event: LoggedEvent): readonly string[] {
  if (event.type !== "agent/inbox/spliced") return []
  const data = event.data
  if (!isRecord(data) || !Array.isArray(data.inserted)) return []
  return data.inserted.flatMap((value) => {
    if (!isRecord(value) || value.role !== "user") return []
    if (!isRecord(value.source) || value.source.kind !== "user") return []
    const id = stringOf(value.id)
    return id === undefined ? [] : [id]
  })
}

export const emptyReadingLog = (sessionId: string): ReadingLog => ({
  fold: emptyFold(sessionId),
  cursor: -1,
  splices: new Map(),
  items: emptyReadingItems(),
})

export const advanceCursor = (log: ReadingLog, seq: number): ReadingLog =>
  seq <= log.cursor ? log : { ...log, cursor: seq }

export function appendEvent(log: ReadingLog, event: LoggedEvent): LogStep {
  if (event.seq <= log.cursor) return { log, owners: [], timeline: [] }
  const sessionId = log.fold.sessionId
  const inserted = insertedUserIds(event)
  const folded = foldEvent(log.fold, event)
  const pending = event.type === "agent/inbox/spliced" ? pendingOf(folded.fold) : []
  let mutable: Map<string, number> | undefined
  const ensure = (): Map<string, number> => {
    mutable ??= new Map(log.splices)
    return mutable
  }
  const hasSplice = (id: string): boolean => (mutable ?? log.splices).has(id)
  const remember = (id: string, seq: number): void => {
    if (hasSplice(id)) return
    if (!pending.some((entry) => entry.id === id)) return
    ensure().set(id, seq)
  }
  const forget = (id: string): void => {
    if (!hasSplice(id)) return
    ensure().delete(id)
  }
  for (const id of inserted) remember(id, event.seq)
  const items = addFolded(log.items, folded.items)
  const owners: TimedPosition[] = []
  if (event.type === "agent/inbox/spliced") {
    for (const id of inserted) {
      const message = pending.find((entry) => entry.id === id)
      if (message === undefined || !isOwnerAuthor(message.author)) continue
      owners.push({
        sessionId,
        seq: (mutable ?? log.splices).get(id) ?? event.seq,
        at: event.time,
      })
    }
  }
  for (const item of folded.items) {
    if (item.kind !== "person") continue
    const seq = (mutable ?? log.splices).get(item.id) ?? item.seq
    forget(item.id)
    if (isOwnerAuthor(item.author)) owners.push({ sessionId, seq, at: item.at })
  }
  const timeline = folded.items.map((item) => ({
    sessionId,
    seq: item.seq,
    at: item.at,
  }))
  return {
    log: { fold: folded.fold, cursor: event.seq, splices: mutable ?? log.splices, items },
    owners,
    timeline,
  }
}

export function itemsOfLogs(
  logs: ReadonlyMap<string, ReadingLog>,
  mains: readonly string[],
): ReadingItems {
  const items: ReadingItems["items"][number][] = []
  const answered = new Set<string>()
  for (const sessionId of mains) {
    const log = logs.get(sessionId)
    if (log === undefined) continue
    items.push(...log.items.items)
    for (const key of log.items.answered) answered.add(key)
  }
  return { items, answered }
}
