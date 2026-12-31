import type { MainPendingMessage, MainTimelineItem } from "../../shared/main-view"

export const TAIL_SLACK_PX = 96

export interface ScrollMetrics {
  readonly scrollHeight: number
  readonly scrollTop: number
  readonly clientHeight: number
}

export interface TailState {
  readonly following: boolean
  readonly lastId: string | undefined
}

export interface TailSettled {
  readonly tail: TailState
  readonly pin: boolean
}

export interface SettleOptions {
  readonly hidden?: boolean
  readonly initial?: boolean
}

export interface TailEntry {
  readonly id: string
  readonly own: boolean
}

export const INITIAL_TAIL: TailState = { following: true, lastId: undefined }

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

export function ownMessageAdded(
  previousLastId: string | undefined,
  entries: readonly TailEntry[],
): boolean {
  return itemsAfter(entries, previousLastId).some((entry) => entry.own)
}

export function followedTail(tail: TailState): TailState {
  return { ...tail, following: true }
}

export function scrolledTo(
  tail: TailState,
  previousTop: number,
  metrics: ScrollMetrics,
  hidden = false,
): TailState {
  if (hidden) return tail
  if (!nearTail(metrics)) {
    const movedUp = metrics.scrollTop < previousTop
    return tail.following && movedUp ? { ...tail, following: false } : tail
  }
  return tail.following ? tail : { ...tail, following: true }
}

export function itemsSettled(
  tail: TailState,
  entries: readonly TailEntry[],
  options: SettleOptions = {},
): TailSettled {
  const lastId = entries.at(-1)?.id
  const own = ownMessageAdded(tail.lastId, entries)
  const follow = (): TailSettled => ({
    tail: tail.following && tail.lastId === lastId ? tail : { following: true, lastId },
    pin: true,
  })
  if (options.initial === true) {
    return tail.following ? follow() : { tail: { ...tail, lastId }, pin: false }
  }
  if (own || (tail.following && options.hidden !== true)) return follow()
  if (options.hidden === true && tail.following && lastId !== tail.lastId) {
    return { tail: { following: false, lastId }, pin: false }
  }
  return { tail: tail.lastId === lastId ? tail : { ...tail, lastId }, pin: false }
}
