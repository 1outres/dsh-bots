import type { SenderRecipient } from "@loutres/dsh-bot-core"
import { readMailboxes, sameAddress } from "./addresses"

export interface RecipientHeaders {
  readonly to?: string
  readonly cc?: string
  readonly bcc?: string
}

function nameOf(name: string | undefined, address: string): string | undefined {
  const trimmed = name?.trim()
  return trimmed === undefined || trimmed === "" || trimmed.toLowerCase() === address
    ? undefined
    : trimmed
}

export function countRecipients(
  messages: Iterable<RecipientHeaders>,
  own: readonly string[],
): SenderRecipient[] {
  const counts = new Map<string, { address: string; name?: string; messages: number }>()
  for (const message of messages) {
    const seen = new Set<string>()
    for (const mailbox of [message.to, message.cc, message.bcc].flatMap(readMailboxes)) {
      const key = mailbox.address.toLowerCase()
      if (seen.has(key) || own.some((address) => sameAddress(key, address))) continue
      seen.add(key)
      const previous = counts.get(key)
      const name = previous?.name ?? nameOf(mailbox.name, key)
      counts.set(key, {
        address: key,
        ...(name === undefined ? {} : { name }),
        messages: (previous?.messages ?? 0) + 1,
      })
    }
  }
  return [...counts.values()]
}
