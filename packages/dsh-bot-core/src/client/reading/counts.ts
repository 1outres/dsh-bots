import type { BotReadingView } from "../../shared/reading"

export const BADGE_LIMIT = 99

export function badgeText(count: number): string {
  return count > BADGE_LIMIT ? `${BADGE_LIMIT}+` : String(count)
}

export function shownCount(view: BotReadingView, hidden: boolean): number {
  if (view.state !== "ready" || hidden) return 0
  return view.unread
}

export function shownCounts(
  views: Readonly<Record<string, BotReadingView>>,
  hidden: ReadonlySet<string>,
): Readonly<Record<string, number>> {
  const counts: Record<string, number> = {}
  for (const [botId, view] of Object.entries(views)) {
    const count = shownCount(view, hidden.has(botId))
    if (count > 0) counts[botId] = count
  }
  return counts
}

export function totalUnread(views: Readonly<Record<string, BotReadingView>>): number {
  return Object.values(views).reduce(
    (sum, view) => sum + (view.state === "ready" ? view.unread : 0),
    0,
  )
}

export function totalShown(counts: Readonly<Record<string, number>>): number {
  return Object.values(counts).reduce((sum, count) => sum + count, 0)
}
