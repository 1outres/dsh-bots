import type {
  ConnectorEvent,
  ConnectorHub,
  Disposer,
  EventInterest,
  EventStreamRef,
  EventSubscription,
  TargetRef,
} from "@loutres/dsh-connectors/contract"
import type { InboxDeliveries } from "./deliveries"
import type { InboxStore } from "./store"

export interface InboxSubscriptionDeps {
  readonly hub: Pick<ConnectorHub, "entries" | "events" | "accounts">
  readonly store: Pick<InboxStore, "mark" | "receive" | "delivery" | "subscribeDeliveries">
  readonly deliveries: Pick<InboxDeliveries, "sync">
  readonly bots: {
    list(): readonly string[]
    subscribe(listener: () => void): Disposer
  }
  readonly shield: (
    botId: string,
    events: readonly ConnectorEvent[],
  ) => Promise<readonly ConnectorEvent[]>
  readonly limit: number
  readonly warn: (message: string) => void
}

export interface InboxSubscription {
  start(): void
  sync(): Promise<void>
  dispose(): void
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

const streamKeyOf = (botId: string, entryId: string, connectionId: string) =>
  JSON.stringify([botId, entryId, connectionId])

interface ActiveRead {
  rerun: boolean
  promise: Promise<void>
}

export function createInboxSubscription(deps: InboxSubscriptionDeps): InboxSubscription {
  let disposed = false
  let off: Disposer | undefined
  const active = new Map<string, ActiveRead>()

  const resolveOf = (botId: string) => {
    try {
      return deps.hub.entries.resolve({ kind: "bot", id: botId })
    } catch (error) {
      deps.warn(
        `bot-core: could not resolve the connector entries of bot "${botId}": ${messageOf(error)}`,
      )
      return undefined
    }
  }

  const interests = (): readonly EventInterest[] => {
    const list: EventInterest[] = []
    for (const botId of deps.bots.list()) {
      const resolved = resolveOf(botId)
      if (resolved === undefined) continue
      const target: TargetRef = { kind: "bot", id: botId }
      for (const item of resolved.entries) {
        if (!item.active || item.events === undefined) continue
        const delivery = deps.store.delivery(botId, item.entry.id)
        if (delivery === undefined || delivery === "off") continue
        list.push({ target, entryId: item.entry.id })
      }
    }
    return list
  }

  const wanted = (botId: string, entryId: string): boolean => {
    const resolved = resolveOf(botId)
    if (resolved === undefined) return false
    const item = resolved.entries.find((candidate) => candidate.entry.id === entryId)
    if (item === undefined || !item.active || item.events === undefined) return false
    const delivery = deps.store.delivery(botId, entryId)
    return delivery !== undefined && delivery !== "off"
  }

  const readStream = async (botId: string, entryId: string, connectionId: string) => {
    const target: TargetRef = { kind: "bot", id: botId }
    const stream: EventStreamRef = { entryId, connectionId }
    let after = deps.store.mark(botId, entryId, connectionId)
    while (!disposed) {
      if (!wanted(botId, entryId)) return
      const read = deps.hub.events.read(stream, after, deps.limit)
      const view = deps.hub.events
        .streams(target)
        .find(
          (candidate) =>
            candidate.stream.entryId === entryId && candidate.stream.connectionId === connectionId,
        )
      const connector = read.records[0]?.connector ?? view?.connector
      if (connector === undefined) {
        if (read.records.length === 0) return
        throw new Error(
          `bot-core: the connector of the stream of entry "${entryId}" and account "${connectionId}" is unknown`,
        )
      }
      const shielded =
        read.records.length === 0
          ? []
          : await deps.shield(
              botId,
              read.records.map((record) => record.event),
            )
      const records = read.records.map((record, index) => {
        const event = shielded[index]
        if (event === undefined) {
          throw new Error("bot-core: the vault guard returned fewer events than it was given")
        }
        return { seq: record.seq, receivedAt: record.receivedAt, event }
      })
      const gap =
        read.gap === false
          ? undefined
          : {
              seq: read.next,
              reason:
                view?.gap === undefined
                  ? "events may have been missed"
                  : `events may have been missed: ${view.gap}`,
            }
      await deps.store.receive({
        botId,
        entryId,
        connectionId,
        connector,
        records,
        ...(gap === undefined ? {} : { gap }),
        mark: read.next,
      })
      if (read.records.length < deps.limit || read.next === after) return
      after = read.next
    }
  }

  const catchUp = (botId: string, entryId: string, connectionId: string): Promise<void> => {
    const key = streamKeyOf(botId, entryId, connectionId)
    const running = active.get(key)
    if (running !== undefined) {
      running.rerun = true
      return running.promise
    }
    const state: ActiveRead = { rerun: false, promise: Promise.resolve() }
    state.promise = (async () => {
      do {
        state.rerun = false
        await readStream(botId, entryId, connectionId)
      } while (state.rerun && !disposed)
    })()
      .catch((error: unknown) => {
        if (!disposed) {
          deps.warn(
            `bot-core: could not read the connector events of entry "${entryId}" of bot "${botId}": ${messageOf(error)}`,
          )
        }
      })
      .finally(() => {
        active.delete(key)
      })
    active.set(key, state)
    return state.promise
  }

  const catchUpAll = async (): Promise<void> => {
    const reads: Promise<void>[] = []
    for (const botId of deps.bots.list()) {
      const resolved = resolveOf(botId)
      if (resolved === undefined) continue
      const target: TargetRef = { kind: "bot", id: botId }
      const entries = new Set<string>()
      for (const item of resolved.entries) {
        if (!item.active || item.events === undefined) continue
        const delivery = deps.store.delivery(botId, item.entry.id)
        if (delivery === undefined || delivery === "off") continue
        entries.add(item.entry.id)
      }
      for (const view of deps.hub.events.streams(target)) {
        if (!entries.has(view.stream.entryId)) continue
        reads.push(catchUp(botId, view.stream.entryId, view.stream.connectionId))
      }
    }
    await Promise.all(reads)
  }

  const sync = async (): Promise<void> => {
    if (disposed) return
    await deps.deliveries.sync()
    if (disposed) return
    deps.hub.events.interestsChanged("bot")
    await catchUpAll()
  }

  const deliver: EventSubscription["deliver"] = (batch) => {
    if (disposed) return
    const streams = new Set<string>()
    for (const record of batch.records) {
      streams.add(JSON.stringify([record.stream.entryId, record.stream.connectionId]))
    }
    for (const stream of streams) {
      const [entryId, connectionId] = JSON.parse(stream) as [string, string]
      void catchUp(batch.target.id, entryId, connectionId)
    }
  }

  const subscriptions: Disposer[] = []
  return {
    start() {
      if (disposed) return
      off = deps.hub.events.subscribe({ targetKind: "bot", interests, deliver })
      subscriptions.push(
        deps.bots.subscribe(() => void sync()),
        deps.hub.entries.subscribe(() => void sync()),
        deps.hub.accounts.subscribe(() => void sync()),
        deps.store.subscribeDeliveries((_botId, _entryId) => void sync()),
      )
      void sync()
    },
    async sync() {
      await sync()
    },
    dispose() {
      if (disposed) return
      disposed = true
      off?.()
      off = undefined
      for (const subscription of subscriptions.splice(0)) subscription()
    },
  }
}
