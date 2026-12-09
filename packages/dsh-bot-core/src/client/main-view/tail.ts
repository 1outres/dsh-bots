import type { MainPendingMessage, MainTimelineItem } from "../../shared/main-view"

export const TAIL_SLACK_PX = 96

export interface ScrollMetrics {
  readonly scrollHeight: number
  readonly scrollTop: number
  readonly clientHeight: number
}

export interface TailState {
  readonly following: boolean
  readonly seenId: string | undefined
  readonly lastId: string | undefined
}

export interface TailSettled {
  readonly tail: TailState
  readonly pin: boolean
}

export interface TailEntry {
  readonly id: string
  readonly own: boolean
}

export const INITIAL_TAIL: TailState = { following: true, seenId: undefined, lastId: undefined }

export function nearTail(metrics: ScrollMetrics): boolean {
  return metrics.scrollHeight - metrics.scrollTop - metrics.clientHeight < TAIL_SLACK_PX
}

export function itemsAfter<Entry extends { readonly id: string }>(
  items: readonly Entry[],
  id: string | undefined,
): readonly Entry[] {
  if (id === undefined) return []
  const index = items.findIndex((item) => item.id === id)
  return index === -1 ? [] : items.slice(index + 1)
}

export function isOwnMessage(item: MainTimelineItem): boolean {
  return item.kind === "person" && item.author.kind === "web"
}

export function tailEntries(
  items: readonly MainTimelineItem[],
  pending: readonly MainPendingMessage[],
): readonly TailEntry[] {
  return [
    ...items.map((item) => ({ id: item.id, own: isOwnMessage(item) })),
    ...pending.map((message) => ({ id: message.id, own: message.author.kind === "web" })),
  ]
}

export function followedTail(tail: TailState): TailState {
  return { following: true, seenId: tail.lastId, lastId: tail.lastId }
}

export function scrolledTo(
  tail: TailState,
  previousTop: number,
  metrics: ScrollMetrics,
): TailState {
  if (!nearTail(metrics)) {
    const movedUp = metrics.scrollTop < previousTop
    return tail.following && movedUp ? { ...tail, following: false } : tail
  }
  return tail.following && tail.seenId === tail.lastId ? tail : followedTail(tail)
}

export function itemsSettled(tail: TailState, entries: readonly TailEntry[]): TailSettled {
  const lastId = entries.at(-1)?.id
  const own = itemsAfter(entries, tail.lastId).some((entry) => entry.own)
  if (tail.following || own) {
    const unchanged = tail.following && tail.seenId === lastId && tail.lastId === lastId
    return { tail: unchanged ? tail : { following: true, seenId: lastId, lastId }, pin: true }
  }
  return { tail: tail.lastId === lastId ? tail : { ...tail, lastId }, pin: false }
}

export function unseenCount(tail: TailState, entries: readonly TailEntry[]): number {
  return tail.following ? 0 : itemsAfter(entries, tail.seenId).length
}
