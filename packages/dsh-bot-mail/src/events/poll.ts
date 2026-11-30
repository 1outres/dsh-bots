import type { BotConnectorEvents, ConnectorEvent, ConnectorJson } from "@1outres/dsh-bot-core"
import type { MailAccount } from "../access/mailbox"
import { oneLine } from "../kit/text"
import type { SentMessages } from "../state/sent-messages"
import { type MailOptions, withServer } from "../tools/context"
import { readItems } from "../tools/reading"

export const MAX_EVENTS = 200
export const POLL_INTERVAL_MS = 60_000

export interface MailEventsOptions extends MailOptions {
  readonly sent: SentMessages
}

export interface InboxCursor {
  readonly uidValidity: number
  readonly uidNext: number
}

const positive = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0

export function cursorOf(value: ConnectorJson | undefined): InboxCursor | undefined {
  const cursor = value as Partial<InboxCursor> | null | undefined
  return positive(cursor?.uidValidity) && positive(cursor?.uidNext)
    ? { uidValidity: cursor.uidValidity, uidNext: cursor.uidNext }
    : undefined
}

export function receivedKind(options: MailOptions): string {
  return `${options.service.id}.message.received`
}

export function mailEvents<H extends MailAccount>(
  options: MailEventsOptions,
): BotConnectorEvents<H> {
  const kind = receivedKind(options)
  return {
    kinds: [{ kind, label: { en: "New email in the inbox", ja: "受信箱への新着メール" } }],
    delivery: "queue",
    intervalMs: POLL_INTERVAL_MS,
    poll: (source, value) =>
      withServer(options, source.connection.access.mailbox, source.signal, async (imap) => {
        const inbox = await imap.open(options.folders.inbox, "read")
        const fresh: InboxCursor = { uidValidity: inbox.uidValidity, uidNext: inbox.uidNext }
        const cursor = cursorOf(value)
        if (cursor === undefined) return { events: [], cursor: { ...fresh } }
        if (cursor.uidValidity !== inbox.uidValidity) {
          return {
            events: [],
            cursor: { ...fresh },
            gap: `the ${options.service.name} inbox was reset (its UIDVALIDITY changed), so some new mail may be missing`,
          }
        }
        const uids = (await imap.search({ uids: { from: cursor.uidNext } }))
          .filter((uid) => uid >= cursor.uidNext)
          .sort((a, b) => a - b)
        const chosen = uids.slice(0, MAX_EVENTS)
        const last = chosen.at(-1)
        const uidNext =
          last === undefined
            ? Math.max(cursor.uidNext, inbox.uidNext)
            : uids.length > chosen.length
              ? last + 1
              : Math.max(last + 1, inbox.uidNext)
        const own = source.connection.access.addresses
        const events: ConnectorEvent[] = []
        for (const item of await readItems(imap, inbox, chosen)) {
          if (item.flags.includes("\\Draft")) continue
          const { message } = item
          const sender = options.sender(message, own)
          const mine =
            sender.kind === "self" &&
            message.messageId !== undefined &&
            options.sent.has(message.messageId)
          events.push({
            key: `${options.service.id}:${item.id}`,
            kind,
            occurredAt: item.internalDate,
            summary: oneLine(
              `From: ${message.from ?? "?"} · Subject: ${message.subject ?? "(no subject)"}`,
            ),
            ref: { message_id: item.id, message_id_header: message.messageId ?? null },
            sender,
            ...(mine ? { own: true } : {}),
          })
        }
        return { events, cursor: { uidValidity: inbox.uidValidity, uidNext } }
      }),
  }
}
