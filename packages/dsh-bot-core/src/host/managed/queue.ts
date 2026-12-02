import { botPrincipalOf } from "../operator/principal"
import type { ObservedInbox, ObservedInboxItem } from "./observed"

export type QueueSender = "owner" | "you" | "other"

export interface QueuedMessage {
  readonly id: string
  readonly mode: "queue" | "steer"
  readonly sender: QueueSender
  readonly firstLine?: string
}

const FIRST_LINE_MAX = 120

function senderOf(item: ObservedInboxItem, botId: string): QueueSender {
  if (item.source.kind !== "user") return "other"
  if (item.source.principal === undefined) return "owner"
  return botPrincipalOf(item.source.principal)?.botId === botId ? "you" : "other"
}

function firstLineOf(item: ObservedInboxItem): string | undefined {
  for (const block of item.content) {
    if (block.type !== "text" || block.text === undefined) continue
    const line = block.text
      .split("\n")
      .map((part) => part.trim())
      .find((part) => part !== "")
    if (line === undefined) continue
    const points = [...line]
    return points.length > FIRST_LINE_MAX
      ? `${points.slice(0, FIRST_LINE_MAX - 1).join("")}…`
      : line
  }
  return undefined
}

const queuedOf =
  (mode: QueuedMessage["mode"], botId: string) =>
  (item: ObservedInboxItem): QueuedMessage => {
    const firstLine = firstLineOf(item)
    return {
      id: item.id,
      mode,
      sender: senderOf(item, botId),
      ...(firstLine === undefined ? {} : { firstLine }),
    }
  }

export function queueOf(inbox: ObservedInbox, botId: string): readonly QueuedMessage[] {
  return [
    ...inbox.nextStep.map(queuedOf("steer", botId)),
    ...inbox.nextTurn.map(queuedOf("queue", botId)),
  ]
}
