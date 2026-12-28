import type { ConnectorEventSource, ConnectorHub } from "@loutres/dsh-connectors/contract"
import { CONNECTOR_EVENT_DELIVERIES, type ConnectorEventDelivery } from "../../shared/inbox"
import type { InboxStore } from "./store"

export type EventUrgency = ConnectorEventSource<unknown>["urgency"]

export function initialDeliveryOf(urgency: EventUrgency): ConnectorEventDelivery {
  return urgency === "immediate" ? "notify" : "queue"
}

export interface InboxDeliveriesDeps {
  readonly hub: Pick<ConnectorHub, "entries">
  readonly store: Pick<
    InboxStore,
    "delivery" | "ensureDelivery" | "setDelivery" | "subscribeDeliveries"
  >
  readonly bots: () => readonly string[]
  readonly warn: (message: string) => void
}

export interface InboxDeliveries {
  of(botId: string, entryId: string): Promise<ConnectorEventDelivery>
  find(botId: string, entryId: string): Promise<ConnectorEventDelivery | undefined>
  set(botId: string, entryId: string, delivery: ConnectorEventDelivery): Promise<void>
  sync(): Promise<void>
  subscribe(listener: (botId: string, entryId: string) => void): () => void
}

export function createInboxDeliveries(deps: InboxDeliveriesDeps): InboxDeliveries {
  const entryOf = (botId: string, entryId: string) => {
    const resolved = deps.hub.entries.resolve({ kind: "bot", id: botId })
    const item = resolved.entries.find((candidate) => candidate.entry.id === entryId)
    if (item === undefined) {
      throw new Error(`entry "${entryId}" is not visible to bot "${botId}"`)
    }
    const events = item.events
    if (events === undefined) {
      throw new Error(`entry "${entryId}" of bot "${botId}" has no events`)
    }
    return { item, events }
  }
  return {
    of(botId, entryId) {
      const item = entryOf(botId, entryId)
      return deps.store.ensureDelivery(botId, entryId, initialDeliveryOf(item.events.urgency))
    },
    async find(botId, entryId) {
      const resolved = deps.hub.entries.resolve({ kind: "bot", id: botId })
      const item = resolved.entries.find((candidate) => candidate.entry.id === entryId)
      if (item === undefined || item.events === undefined) return undefined
      return deps.store.ensureDelivery(botId, entryId, initialDeliveryOf(item.events.urgency))
    },
    async set(botId, entryId, delivery) {
      if (!CONNECTOR_EVENT_DELIVERIES.includes(delivery)) {
        throw new Error(`events must be one of ${CONNECTOR_EVENT_DELIVERIES.join(", ")}`)
      }
      entryOf(botId, entryId)
      await deps.store.setDelivery(botId, entryId, delivery)
    },
    async sync() {
      for (const botId of deps.bots()) {
        let resolved: ReturnType<typeof deps.hub.entries.resolve>
        try {
          resolved = deps.hub.entries.resolve({ kind: "bot", id: botId })
        } catch (error) {
          deps.warn(
            `bot-core: could not resolve the connector entries of bot "${botId}": ${error instanceof Error ? error.message : String(error)}`,
          )
          continue
        }
        for (const item of resolved.entries) {
          if (!item.active || item.events === undefined) continue
          await deps.store.ensureDelivery(
            botId,
            item.entry.id,
            initialDeliveryOf(item.events.urgency),
          )
        }
      }
    },
    subscribe: (listener) => deps.store.subscribeDeliveries(listener),
  }
}
