import type { ConnectorEventDelivery } from "../../shared/inbox"
import type { NoticeContent } from "../notices/outbox"
import { storageClosed } from "../storage/lifetime"
import { groupInboxEvents } from "./group"
import type { InboxStore } from "./store"
import { type EventGroup, eventNotice } from "./texts"

export interface InboxDeliveryDeps {
  readonly store: Pick<InboxStore, "unread" | "unreadStreams" | "notified" | "subscribe">
  readonly delivery: (botId: string, entryId: string) => ConnectorEventDelivery | undefined
  readonly connectorName: (connectorId: string) => string | undefined
  readonly account: (connectionId: string) => string
  readonly enqueue: (botId: string, notice: NoticeContent) => Promise<void>
  readonly newNonce: () => string
  readonly later: (ms: number, work: () => void) => () => void
  readonly batchMs: number
  readonly warn: (message: string) => void
}

export interface InboxDelivery {
  start(): void
  sync(botId: string): void
  dispose(): void
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

export function createInboxDelivery(deps: InboxDeliveryDeps): InboxDelivery {
  const timers = new Map<string, () => void>()
  let closed = false

  const groupsOf = (botId: string): EventGroup[] => {
    const entries = new Map<string, { readonly entryId: string; readonly connector: string }>()
    for (const stream of deps.store.unreadStreams()) {
      if (stream.botId !== botId) continue
      if (deps.delivery(botId, stream.entryId) !== "notify") continue
      entries.set(`${stream.entryId}\u0000${stream.connector}`, {
        entryId: stream.entryId,
        connector: stream.connector,
      })
    }
    const groups: EventGroup[] = []
    for (const { entryId, connector } of entries.values()) {
      const name = deps.connectorName(connector)
      if (name === undefined) continue
      groups.push(
        ...groupInboxEvents(
          deps.store.unread(botId, entryId),
          { id: connector, name },
          deps.account,
        ),
      )
    }
    return groups
  }

  const flush = async (botId: string) => {
    const groups = groupsOf(botId)
    const events = groups.flatMap((group) => group.events)
    if (events.length === 0) return
    await deps.enqueue(botId, eventNotice(groups, deps.newNonce()))
    await deps.store.notified(events.map((event) => event.id))
  }

  const arm = (botId: string) => {
    if (closed || timers.has(botId)) return
    timers.set(
      botId,
      deps.later(deps.batchMs, () => {
        timers.delete(botId)
        flush(botId).catch((error: unknown) => {
          if (storageClosed(error)) return
          deps.warn(
            `bot-core: could not tell bot "${botId}" of its connector events: ${messageOf(error)}`,
          )
        })
      }),
    )
  }

  const wants = (botId: string, entryId: string) =>
    deps.delivery(botId, entryId) === "notify" && deps.store.unread(botId, entryId).length > 0

  const off = deps.store.subscribe((botId, entryId) => {
    if (wants(botId, entryId)) arm(botId)
  })

  return {
    start() {
      for (const stream of deps.store.unreadStreams()) {
        if (deps.delivery(stream.botId, stream.entryId) === "notify") arm(stream.botId)
      }
    },
    sync(botId) {
      for (const stream of deps.store.unreadStreams()) {
        if (stream.botId !== botId) continue
        if (wants(botId, stream.entryId)) arm(botId)
      }
    },
    dispose() {
      closed = true
      off()
      for (const cancel of timers.values()) cancel()
      timers.clear()
    },
  }
}
