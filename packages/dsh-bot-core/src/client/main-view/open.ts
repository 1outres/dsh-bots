import type { BotReadingView } from "../../shared/reading"
import type { TimelineState } from "./state"

export function timelineOpened(
  opened: boolean,
  timeline: TimelineState,
  reading: BotReadingView,
): boolean {
  return opened || (timeline.status === "ready" && reading.state !== "loading")
}

export function showsSkeleton(
  timeline: TimelineState,
  reading: BotReadingView,
  opened: boolean,
): boolean {
  if (timeline.status === "failed") return false
  return timeline.status === "loading" || (!opened && reading.state === "loading")
}
