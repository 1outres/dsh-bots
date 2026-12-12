import type { Message } from "@deepseek-ai/dsh-llm"
import { deriveEventMessage, type SessionEvent } from "@deepseek-ai/dsh-session"
import { currentSessionMessageProjections } from "@deepseek-ai/dsh-session-format-catalog/message-projections"
import { foldSurface } from "@deepseek-ai/dsh-session-store"
import type { TranscriptMessage } from "../spoken-messages"

export function sessionMessages(events: readonly SessionEvent[]): readonly TranscriptMessage[] {
  const { nodes, projectedMessages } = foldSurface(events, currentSessionMessageProjections)
  const bySeq = new Map(events.map((event) => [event.seq, event]))
  const messages: Message[] = []
  for (const seq of nodes) {
    const event = bySeq.get(seq)
    if (event === undefined) continue
    const message = deriveEventMessage(event, projectedMessages)
    if (message !== null) messages.push(message)
  }
  return messages as readonly TranscriptMessage[]
}
