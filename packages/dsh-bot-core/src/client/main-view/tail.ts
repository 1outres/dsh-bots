import type { MainTimelineItem } from "../../shared/main-view"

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

export const INITIAL_TAIL: TailState = { following: true, seenId: undefined, lastId: undefined }

export function nearTail(metrics: ScrollMetrics): boolean {
  return metrics.scrollHeight - metrics.scrollTop - metrics.clientHeight < TAIL_SLACK_PX
}

export function itemsAfter(
  items: readonly MainTimelineItem[],
  id: string | undefined,
): readonly MainTimelineItem[] {
  if (id === undefined) return []
  const index = items.findIndex((item) => item.id === id)
  return index === -1 ? [] : items.slice(index + 1)
}

export function isOwnMessage(item: MainTimelineItem): boolean {
  return item.kind === "person" && item.author.kind === "web"
}

export function followedTail(tail: TailState): TailState {
  return { following: true, seenId: tail.lastId, lastId: tail.lastId }
}

export function scrolledTo(tail: TailState, near: boolean): TailState {
  if (!near) return tail.following ? { ...tail, following: false } : tail
  return tail.following && tail.seenId === tail.lastId ? tail : followedTail(tail)
}

export function itemsSettled(tail: TailState, items: readonly MainTimelineItem[]): TailSettled {
  const lastId = items.at(-1)?.id
  const own = itemsAfter(items, tail.lastId).some(isOwnMessage)
  if (tail.following || own) {
    const unchanged = tail.following && tail.seenId === lastId && tail.lastId === lastId
    return { tail: unchanged ? tail : { following: true, seenId: lastId, lastId }, pin: true }
  }
  return { tail: tail.lastId === lastId ? tail : { ...tail, lastId }, pin: false }
}

export function unseenCount(tail: TailState, items: readonly MainTimelineItem[]): number {
  return tail.following ? 0 : itemsAfter(items, tail.seenId).length
}
