import { createSentMessages, type SentMessagesOptions } from "./sent-messages"

export interface SentDrafts {
  remember(draftId: string): void
  has(draftId: string): boolean
}

export function createSentDrafts(options: SentMessagesOptions): SentDrafts {
  return createSentMessages(options)
}
