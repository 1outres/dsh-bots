import type { SessionEventLike } from "../channels/feed"
import type { GoalEnd } from "./notice"

export const GOAL_CHANGE_EVENT = "goal/change"

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null

export function goalEndOf(event: SessionEventLike): GoalEnd | undefined {
  if (event.type !== GOAL_CHANGE_EVENT || !isRecord(event.data)) return undefined
  const { operation, goal } = event.data
  if (!isRecord(goal)) return undefined
  if (operation === "complete" && goal.phase === "complete") return { phase: "complete" }
  if (operation !== "block" || goal.phase !== "blocked") return undefined
  const reason = isRecord(goal.blockedReason) ? goal.blockedReason.message : undefined
  return typeof reason === "string" ? { phase: "blocked", reason } : undefined
}
