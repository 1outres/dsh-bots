import type { ConnectorJson } from "@loutres/dsh-connectors/contract"
import { z } from "zod"
import { CONNECTOR_EVENT_DELIVERIES } from "../../shared/inbox"

const time = z.number().int().nonnegative()

export const INBOX_EVENT_STATES = ["new", "notified", "acked"] as const

export type InboxEventState = (typeof INBOX_EVENT_STATES)[number]

export const inboxEventSchema = z.object({
  id: z.string().min(1),
  connector: z.string().min(1),
  kind: z.string().min(1),
  occurredAt: time,
  receivedAt: time,
  summary: z.string(),
  ref: z.json(),
  own: z.boolean(),
  gap: z.boolean(),
  state: z.enum(INBOX_EVENT_STATES),
  seq: z.number().int().nonnegative(),
})

export type InboxEventRecord = Omit<z.infer<typeof inboxEventSchema>, "ref"> & {
  readonly ref: ConnectorJson
}

export interface InboxEvent extends InboxEventRecord {
  readonly botId: string
  readonly entryId: string
  readonly connectionId: string
  readonly key: string
}

export function inboxEventKey(
  botId: string,
  entryId: string,
  connectionId: string,
  key: string,
): string {
  return JSON.stringify([botId, entryId, connectionId, key])
}

export function inboxEventKeyParts(stored: string): readonly [string, string, string, string] {
  const parts = JSON.parse(stored) as [string, string, string, string]
  if (
    !Array.isArray(parts) ||
    parts.length !== 4 ||
    parts.some((part) => typeof part !== "string")
  ) {
    throw new Error(
      `bot-core: the inbox event key "${stored}" is not a bot, entry, account and key`,
    )
  }
  return parts
}

export function inboxMarkKey(botId: string, entryId: string, connectionId: string): string {
  return JSON.stringify([botId, entryId, connectionId])
}

export function inboxMarkKeyParts(stored: string): readonly [string, string, string] {
  const parts = JSON.parse(stored) as [string, string, string]
  if (
    !Array.isArray(parts) ||
    parts.length !== 3 ||
    parts.some((part) => typeof part !== "string")
  ) {
    throw new Error(`bot-core: the inbox mark key "${stored}" is not a bot, entry and account`)
  }
  return parts
}

export function inboxDeliveryKey(botId: string, entryId: string): string {
  return JSON.stringify([botId, entryId])
}

export function inboxDeliveryKeyParts(stored: string): readonly [string, string] {
  const parts = JSON.parse(stored) as [string, string]
  if (
    !Array.isArray(parts) ||
    parts.length !== 2 ||
    parts.some((part) => typeof part !== "string")
  ) {
    throw new Error(`bot-core: the inbox delivery key "${stored}" is not a bot and entry`)
  }
  return parts
}

export const EVENTS_DOMAIN = {
  name: "dsh_bot_events",
  version: 1,
  invalidRecords: "backup-and-skip",
  tables: {
    events: { valueSchema: inboxEventSchema },
    marks: { valueSchema: time },
    deliveries: { valueSchema: z.enum(CONNECTOR_EVENT_DELIVERIES) },
  },
} as const
