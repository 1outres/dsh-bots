export interface SentMessages {
  remember(messageId: string): void
  has(messageId: string): boolean
}

export interface SentMessagesOptions {
  readonly now: () => number
  readonly keepMs: number
  readonly limit: number
}

export function createSentMessages(options: SentMessagesOptions): SentMessages {
  const sent = new Map<string, number>()
  const prune = () => {
    const oldest = options.now() - options.keepMs
    for (const [id, at] of sent) if (at < oldest) sent.delete(id)
    while (sent.size > options.limit) {
      const first = sent.keys().next()
      if (first.done === true) break
      sent.delete(first.value)
    }
  }
  return {
    remember(messageId) {
      sent.delete(messageId)
      sent.set(messageId, options.now())
      prune()
    },
    has(messageId) {
      prune()
      return sent.has(messageId)
    },
  }
}
