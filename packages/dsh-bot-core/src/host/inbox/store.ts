import type { ConnectorEvent } from "@loutres/dsh-connectors/contract"
import type { ConnectorEventDelivery } from "../../shared/inbox"
import type { BotTable } from "../registry"
import type { WriteQueue } from "../storage/lifetime"
import {
  type InboxEvent,
  type InboxEventRecord,
  inboxDeliveryKey,
  inboxDeliveryKeyParts,
  inboxEventKey,
  inboxEventKeyParts,
  inboxMarkKey,
  inboxMarkKeyParts,
} from "./domain"

export interface InboxStoreDeps {
  readonly queue: WriteQueue
  readonly events: BotTable<InboxEventRecord>
  readonly marks: BotTable<number>
  readonly deliveries: BotTable<ConnectorEventDelivery>
  newId(): string
  now(): number
  readonly maxPerStream: number
  readonly retentionMs: number
  readonly unreadRetentionMs: number
}

export interface IncomingEvent {
  readonly seq: number
  readonly event: ConnectorEvent
  readonly receivedAt: number
}

export interface InboxGap {
  readonly seq: number
  readonly reason: string
}

export interface InboxReceive {
  readonly botId: string
  readonly entryId: string
  readonly connectionId: string
  readonly connector: string
  readonly records: readonly IncomingEvent[]
  readonly gap?: InboxGap
  readonly mark: number
}

export interface InboxUnreadStream {
  readonly botId: string
  readonly entryId: string
  readonly connectionId: string
  readonly connector: string
}

export interface InboxStore {
  receive(input: InboxReceive): Promise<void>
  mark(botId: string, entryId: string, connectionId: string): number
  unread(botId: string, entryId: string): readonly InboxEvent[]
  unreadStreams(): readonly InboxUnreadStream[]
  notified(ids: readonly string[]): Promise<void>
  acknowledge(botId: string, entryId: string, ids: readonly string[]): Promise<readonly string[]>
  delivery(botId: string, entryId: string): ConnectorEventDelivery | undefined
  ensureDelivery(
    botId: string,
    entryId: string,
    initial: ConnectorEventDelivery,
  ): Promise<ConnectorEventDelivery>
  setDelivery(botId: string, entryId: string, delivery: ConnectorEventDelivery): Promise<void>
  prune(keep: (botId: string, entryId: string, connectionId: string) => boolean): Promise<void>
  pruneMarks(keep: (botId: string, entryId: string, connectionId: string) => boolean): Promise<void>
  pruneDeliveries(keep: (botId: string, entryId: string) => boolean): Promise<void>
  subscribe(listener: (botId: string, entryId: string) => void): () => void
  subscribeDeliveries(listener: (botId: string, entryId: string) => void): () => void
}

const MAX_SUMMARY = 500

const order = (a: InboxEvent, b: InboxEvent) =>
  a.receivedAt - b.receivedAt || Number(b.gap) - Number(a.gap) || a.occurredAt - b.occurredAt

const streamOf = (botId: string, entryId: string, connectionId: string) =>
  JSON.stringify([botId, entryId, connectionId])

export function createInboxStore(deps: InboxStoreDeps): InboxStore {
  const listeners = new Set<(botId: string, entryId: string) => void>()
  const deliveryListeners = new Set<(botId: string, entryId: string) => void>()
  const changed = (botId: string, entryId: string) => {
    for (const listener of [...listeners]) listener(botId, entryId)
  }
  const deliveryChanged = (botId: string, entryId: string) => {
    for (const listener of [...deliveryListeners]) listener(botId, entryId)
  }
  const all = (): InboxEvent[] =>
    [...deps.events.entries()].map(([stored, record]) => {
      const [botId, entryId, connectionId, key] = inboxEventKeyParts(stored)
      return { ...record, botId, entryId, connectionId, key }
    })
  const keyOf = (event: InboxEvent) =>
    inboxEventKey(event.botId, event.entryId, event.connectionId, event.key)

  const gapRecord = (
    input: {
      readonly botId: string
      readonly entryId: string
      readonly connectionId: string
      readonly connector: string
    },
    seq: number,
    reason: string,
  ): InboxEventRecord => {
    const now = deps.now()
    return {
      id: deps.newId(),
      connector: input.connector,
      kind: "gap",
      occurredAt: now,
      receivedAt: now,
      summary: reason.slice(0, MAX_SUMMARY),
      ref: null,
      own: false,
      gap: true,
      state: "new",
      seq,
    }
  }

  const gapKeyOf = (gap: InboxEventRecord) => `gap:${gap.id}`

  const trim = async (botId: string, entryId: string, connectionId: string, connector: string) => {
    const stream = all()
      .filter(
        (record) =>
          record.botId === botId &&
          record.entryId === entryId &&
          record.connectionId === connectionId,
      )
      .sort(order)
    const excess = stream.length - deps.maxPerStream
    if (excess <= 0) return false
    const untaken = (record: InboxEvent) => record.state === "new" && !record.gap
    const dropped = stream.slice(0, stream.slice(0, excess).some(untaken) ? excess + 1 : excess)
    const lost = dropped.filter(untaken).length
    for (const record of dropped) await deps.events.delete(keyOf(record))
    if (lost === 0) return false
    const gap = gapRecord(
      { botId, entryId, connectionId, connector },
      0,
      `${lost} older events were dropped before anyone took them: too many were waiting`,
    )
    await deps.events.put(inboxEventKey(botId, entryId, connectionId, gapKeyOf(gap)), gap)
    return true
  }

  return {
    receive(input) {
      return deps.queue.run(async () => {
        const fresh = new Set<boolean>()
        if (input.gap !== undefined) {
          const gap = gapRecord(input, input.gap.seq, input.gap.reason)
          await deps.events.put(
            inboxEventKey(input.botId, input.entryId, input.connectionId, gapKeyOf(gap)),
            gap,
          )
          fresh.add(true)
        }
        const known = new Set(
          [...deps.events.entries()]
            .map(([stored]) => stored)
            .filter((stored) => {
              const [botId, entryId, connectionId] = inboxEventKeyParts(stored)
              return (
                botId === input.botId &&
                entryId === input.entryId &&
                connectionId === input.connectionId
              )
            }),
        )
        for (const { seq, event, receivedAt } of input.records) {
          const key = inboxEventKey(input.botId, input.entryId, input.connectionId, event.key)
          if (known.has(key)) continue
          known.add(key)
          const own = event.own === true
          await deps.events.put(key, {
            id: deps.newId(),
            connector: input.connector,
            kind: event.kind,
            occurredAt: event.occurredAt,
            receivedAt,
            summary: event.summary.slice(0, MAX_SUMMARY),
            ref: event.ref,
            own,
            gap: false,
            state: own ? "acked" : "new",
            seq,
          })
          if (!own) fresh.add(true)
        }
        await deps.marks.put(
          inboxMarkKey(input.botId, input.entryId, input.connectionId),
          input.mark,
        )
        const trimmed = await trim(input.botId, input.entryId, input.connectionId, input.connector)
        if (trimmed) fresh.add(true)
        if (fresh.size > 0) changed(input.botId, input.entryId)
      })
    },
    mark(botId, entryId, connectionId) {
      return deps.marks.get(inboxMarkKey(botId, entryId, connectionId)) ?? 0
    },
    unread(botId, entryId) {
      return all()
        .filter(
          (record) =>
            record.botId === botId && record.entryId === entryId && record.state === "new",
        )
        .sort(order)
    },
    unreadStreams() {
      const streams = new Map<string, InboxUnreadStream>()
      for (const record of all()) {
        if (record.state !== "new") continue
        const key = streamOf(record.botId, record.entryId, record.connectionId)
        if (streams.has(key)) continue
        streams.set(key, {
          botId: record.botId,
          entryId: record.entryId,
          connectionId: record.connectionId,
          connector: record.connector,
        })
      }
      return [...streams.values()]
    },
    notified(ids) {
      return deps.queue.run(async () => {
        const wanted = new Set(ids)
        const streams = new Set<string>()
        for (const record of all()) {
          if (!wanted.has(record.id) || record.state !== "new") continue
          await deps.events.put(keyOf(record), {
            id: record.id,
            connector: record.connector,
            kind: record.kind,
            occurredAt: record.occurredAt,
            receivedAt: record.receivedAt,
            summary: record.summary,
            ref: record.ref,
            own: record.own,
            gap: record.gap,
            state: "notified",
            seq: record.seq,
          })
          const key = JSON.stringify([record.botId, record.entryId])
          streams.add(key)
        }
        for (const stream of streams) {
          const [botId, entryId] = JSON.parse(stream) as [string, string]
          changed(botId, entryId)
        }
      })
    },
    acknowledge(botId, entryId, ids) {
      return deps.queue.run(async () => {
        const wanted = new Set(ids)
        const acked: string[] = []
        for (const record of all()) {
          if (
            record.botId !== botId ||
            record.entryId !== entryId ||
            !wanted.has(record.id) ||
            record.state !== "new"
          ) {
            continue
          }
          await deps.events.put(keyOf(record), {
            id: record.id,
            connector: record.connector,
            kind: record.kind,
            occurredAt: record.occurredAt,
            receivedAt: record.receivedAt,
            summary: record.summary,
            ref: record.ref,
            own: record.own,
            gap: record.gap,
            state: "acked",
            seq: record.seq,
          })
          acked.push(record.id)
        }
        if (acked.length > 0) changed(botId, entryId)
        return acked
      })
    },
    delivery(botId, entryId) {
      return deps.deliveries.get(inboxDeliveryKey(botId, entryId))
    },
    ensureDelivery(botId, entryId, initial) {
      return deps.queue.run(async () => {
        const key = inboxDeliveryKey(botId, entryId)
        const current = deps.deliveries.get(key)
        if (current !== undefined) return current
        await deps.deliveries.put(key, initial)
        deliveryChanged(botId, entryId)
        return initial
      })
    },
    setDelivery(botId, entryId, delivery) {
      return deps.queue.run(async () => {
        await deps.deliveries.put(inboxDeliveryKey(botId, entryId), delivery)
        deliveryChanged(botId, entryId)
      })
    },
    prune(keep) {
      return deps.queue.run(async () => {
        const now = deps.now()
        const streams = new Set<string>()
        for (const record of all()) {
          const limit = record.state === "new" ? deps.unreadRetentionMs : deps.retentionMs
          if (
            keep(record.botId, record.entryId, record.connectionId) &&
            now - record.receivedAt <= limit
          ) {
            continue
          }
          await deps.events.delete(keyOf(record))
          if (record.state === "new") {
            streams.add(JSON.stringify([record.botId, record.entryId]))
          }
        }
        for (const stream of streams) {
          const [botId, entryId] = JSON.parse(stream) as [string, string]
          changed(botId, entryId)
        }
      })
    },
    pruneMarks(keep) {
      return deps.queue.run(async () => {
        for (const [stored] of [...deps.marks.entries()]) {
          const [botId, entryId, connectionId] = inboxMarkKeyParts(stored)
          if (!keep(botId, entryId, connectionId)) await deps.marks.delete(stored)
        }
      })
    },
    pruneDeliveries(keep) {
      return deps.queue.run(async () => {
        for (const [stored] of [...deps.deliveries.entries()]) {
          const [botId, entryId] = inboxDeliveryKeyParts(stored)
          if (!keep(botId, entryId)) await deps.deliveries.delete(stored)
        }
      })
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    subscribeDeliveries(listener) {
      deliveryListeners.add(listener)
      return () => {
        deliveryListeners.delete(listener)
      }
    },
  }
}
