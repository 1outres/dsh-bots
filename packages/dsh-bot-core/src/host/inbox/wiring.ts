import type { Context } from "@deepseek-ai/cordis"
import type { ConnectorEvent, ConnectorHub } from "@loutres/dsh-connectors/contract"
import type { ConnectorEventDelivery } from "../../shared/inbox"
import type { HeartbeatWaiting } from "../heartbeat/decide"
import type { NoticeContent } from "../notices/outbox"
import type { BotTable } from "../registry"
import { storageClosed, type WriteQueue } from "../storage/lifetime"
import type { BotOwnToolProvider } from "../target/surface"
import { createInboxDeliveries, type InboxDeliveries } from "./deliveries"
import { createInboxDelivery } from "./delivery"
import type { InboxEventRecord } from "./domain"
import { accountNameOf } from "./names"
import { createInboxStore, type InboxStore } from "./store"
import { createInboxSubscription } from "./subscription"
import { createInboxTools } from "./tools"
import { waitingEvents } from "./waiting"

const READ_LIMIT = 100

export interface InboxTables {
  readonly events: BotTable<InboxEventRecord>
  readonly marks: BotTable<number>
  readonly deliveries: BotTable<ConnectorEventDelivery>
}

export interface InboxWiringDeps {
  readonly ctx: Context
  readonly queue: WriteQueue
  readonly hub: Pick<ConnectorHub, "entries" | "events" | "accounts" | "catalog">
  openTables(): Promise<InboxTables>
  readonly newId: () => string
  readonly newNonce: () => string
  readonly now: () => number
  readonly maxPerStream: number
  readonly retentionMs: number
  readonly unreadRetentionMs: number
  readonly bots: {
    list(): readonly string[]
    subscribe(listener: () => void): () => void
  }
  readonly shield: (
    botId: string,
    events: readonly ConnectorEvent[],
  ) => Promise<readonly ConnectorEvent[]>
  readonly later: (ms: number, work: () => void) => () => void
  readonly batchMs: number
  readonly pruneEveryMs: number
  readonly warn: (message: string) => void
  readonly enqueueEvent: (botId: string, notice: NoticeContent) => Promise<void>
}

export interface InboxWiring {
  readonly store: InboxStore
  readonly deliveries: InboxDeliveries
  readonly tools: BotOwnToolProvider
  readonly tables: InboxTables
  waiting(botId: string): HeartbeatWaiting[]
  pruneNow(): Promise<void>
  start(): void
}

export async function createInboxWiring(deps: InboxWiringDeps): Promise<InboxWiring> {
  const tables = await deps.openTables()
  const store = createInboxStore({
    queue: deps.queue,
    events: tables.events,
    marks: tables.marks,
    deliveries: tables.deliveries,
    newId: deps.newId,
    now: deps.now,
    maxPerStream: deps.maxPerStream,
    retentionMs: deps.retentionMs,
    unreadRetentionMs: deps.unreadRetentionMs,
  })
  const deliveries = createInboxDeliveries({
    hub: deps.hub,
    store,
    bots: deps.bots.list,
    warn: deps.warn,
  })
  const subscription = createInboxSubscription({
    hub: deps.hub,
    store,
    deliveries,
    bots: deps.bots,
    shield: deps.shield,
    limit: READ_LIMIT,
    warn: deps.warn,
  })
  const delivery = createInboxDelivery({
    store,
    delivery: (botId, entryId) => store.delivery(botId, entryId),
    connectorName: (connectorId) =>
      deps.hub.catalog().find((item) => item.id === connectorId)?.name.en,
    account: (connectionId) => accountNameOf(deps.hub.accounts.connections(), connectionId),
    enqueue: deps.enqueueEvent,
    newNonce: deps.newNonce,
    later: deps.later,
    batchMs: deps.batchMs,
    warn: deps.warn,
  })
  const tools = createInboxTools({
    hub: deps.hub,
    store,
    newNonce: deps.newNonce,
  })
  const provider: BotOwnToolProvider = {
    tools: (botId, sessionClass) => tools.tools(botId, sessionClass),
    call: (botId, call) => tools.call(botId, call),
    subscribe(botId, listener) {
      const offs = [
        deps.hub.entries.subscribe(() => listener()),
        deliveries.subscribe((changedBot) => {
          if (changedBot === botId) listener()
        }),
      ]
      return () => {
        for (const off of offs) off()
      }
    },
  }

  const resolvedOf = (botId: string) => {
    try {
      return deps.hub.entries.resolve({ kind: "bot", id: botId })
    } catch (error) {
      deps.warn(
        `bot-core: could not resolve the connector entries of bot "${botId}": ${error instanceof Error ? error.message : String(error)}`,
      )
      return undefined
    }
  }

  const pruneNow = async (): Promise<void> => {
    await deliveries.sync()
    const entries = new Map<
      string,
      Map<string, { readonly accounts: ReadonlySet<string>; readonly active: boolean }>
    >()
    for (const botId of deps.bots.list()) {
      const resolved = resolvedOf(botId)
      if (resolved === undefined) continue
      const list = new Map<
        string,
        { readonly accounts: ReadonlySet<string>; readonly active: boolean }
      >()
      for (const item of resolved.entries) {
        if (item.events === undefined) continue
        list.set(item.entry.id, {
          accounts: new Set(item.values.accounts),
          active: item.active,
        })
      }
      entries.set(botId, list)
    }
    const visible = (botId: string, entryId: string) => entries.get(botId)?.get(entryId)
    const results = await Promise.allSettled([
      store.prune((botId, entryId, connectionId) => {
        const entry = visible(botId, entryId)
        if (entry === undefined) return false
        const status = store.delivery(botId, entryId)
        if (status === undefined || status === "off") return false
        return entry.active && entry.accounts.has(connectionId)
      }),
      store.pruneMarks(
        (botId, entryId, connectionId) =>
          visible(botId, entryId)?.accounts.has(connectionId) ?? false,
      ),
      store.pruneDeliveries((botId, entryId) => visible(botId, entryId) !== undefined),
    ])
    for (const result of results) {
      if (result.status !== "rejected") continue
      if (storageClosed(result.reason)) continue
      deps.warn(`bot-core: could not prune the connector inbox: ${String(result.reason)}`)
    }
  }

  let started = false
  let stopped = false
  let pruneCancel: () => void = () => {}
  const reportPruneError = (error: unknown) => {
    if (storageClosed(error)) return
    deps.warn(`bot-core: could not prune the connector inbox: ${String(error)}`)
  }
  const runPrune = (): void => {
    void pruneNow().catch(reportPruneError)
  }
  const schedulePrune = (): void => {
    if (stopped) return
    pruneCancel = deps.later(deps.pruneEveryMs, () => {
      schedulePrune()
      runPrune()
    })
  }

  return {
    store,
    deliveries,
    tools: provider,
    tables,
    waiting: (botId) => waitingEvents({ hub: deps.hub, store }, botId),
    pruneNow,
    start() {
      if (started) return
      started = true
      subscription.start()
      delivery.start()
      schedulePrune()
      runPrune()
      deps.ctx.effect(() => {
        const offs = [
          deliveries.subscribe((botId) => {
            delivery.sync(botId)
            runPrune()
          }),
          deps.hub.entries.subscribe(runPrune),
          deps.bots.subscribe(runPrune),
        ]
        return () => {
          stopped = true
          for (const off of offs) off()
          pruneCancel()
          pruneCancel = () => {}
          subscription.dispose()
          delivery.dispose()
        }
      }, "bot-core: connector inbox")
    },
  }
}
