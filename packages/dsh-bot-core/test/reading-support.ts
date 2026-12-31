import type { SessionLog } from "../src/host/conversations/history"
import type { SessionLogReader } from "../src/host/conversations/tools"
import type { BotReadingRecord } from "../src/host/reading/domain"
import { createReadingStore } from "../src/host/reading/store"
import { createReadingTracker, type ReadingTracker } from "../src/host/reading/tracker"
import type { BotMainRecord, BotTable } from "../src/host/registry"
import type { ConnectorActionView } from "../src/shared/approvals"
import type { BotReadingSnapshot, BotReadingView } from "../src/shared/reading"
import { memoryTable } from "./channels-support"
import { writeQueue } from "./support/storage"

export interface ReadingSetupOptions {
  readonly logs?: Readonly<Record<string, SessionLog>>
  readonly mains?: Readonly<Record<string, readonly BotMainRecord[]>>
  readonly actions?: readonly ConnectorActionView[]
  readonly records?: Readonly<Record<string, BotReadingRecord>>
  readonly positions?: BotTable<BotReadingRecord>
  readonly now?: number
  readonly available?: boolean
  readonly read?: SessionLogReader
}

export function readingSetup(options: ReadingSetupOptions = {}) {
  const created = options.positions === undefined ? memoryTable<BotReadingRecord>() : undefined
  const positions = options.positions ?? (created as BotTable<BotReadingRecord>)
  if (created !== undefined) {
    for (const [botId, record] of Object.entries(options.records ?? {}))
      created.rows.set(botId, record)
  }
  const now = options.now ?? 100
  const store = createReadingStore({
    readingPositions: positions,
    queue: writeQueue(),
    now: () => now,
  })
  const logs = new Map(Object.entries(options.logs ?? {}))
  const mains = new Map(
    Object.entries(options.mains ?? { bot: [{ sessionId: "s" }] }).map(([botId, list]) => [
      botId,
      [...list],
    ]),
  )
  const actions = new Map((options.actions ?? []).map((action) => [action.id, action]))
  const actionListeners = new Set<(action: ConnectorActionView) => void>()
  const botListeners = new Set<() => void>()
  const historyListeners = new Set<() => void>()
  let available = options.available ?? true
  let failure: string | undefined
  let hook: ((sessionId: string) => Promise<void>) | undefined
  const reads: string[] = []
  const warnings: string[] = []
  let actionViews = 0
  const read: SessionLogReader = async (sessionId, signal) => {
    reads.push(sessionId)
    if (failure !== undefined) throw new Error(failure)
    if (hook !== undefined) await hook(sessionId)
    if (options.read !== undefined) return options.read(sessionId, signal)
    return logs.get(sessionId)
  }
  const tracker: ReadingTracker = createReadingTracker({
    botIds: () => [...mains.keys()],
    mainsOf: (botId) => mains.get(botId),
    botOfMain: (sessionId) =>
      [...mains.entries()].find(([, list]) => list.at(-1)?.sessionId === sessionId)?.[0],
    history: {
      reader: () => (available ? read : undefined),
      subscribe(listener) {
        historyListeners.add(listener)
        return () => {
          historyListeners.delete(listener)
        }
      },
    },
    actions: {
      view: (actionId) => {
        actionViews += 1
        return actions.get(actionId)
      },
      subscribe(listener) {
        actionListeners.add(listener)
        return () => {
          actionListeners.delete(listener)
        }
      },
    },
    store,
    subscribeBots(listener) {
      botListeners.add(listener)
      return () => {
        botListeners.delete(listener)
      }
    },
    now: () => now,
    warn: (message) => {
      warnings.push(message)
    },
    signal: new AbortController().signal,
  })

  const publishBots = () => {
    for (const listener of [...botListeners]) listener()
  }
  const waitFor = async (
    predicate: (snapshot: BotReadingSnapshot) => boolean,
    timeoutMs = 2000,
  ): Promise<BotReadingSnapshot> => {
    const abort = new AbortController()
    const timer = setTimeout(() => abort.abort(), timeoutMs)
    const stream = tracker.watch(abort.signal)[Symbol.asyncIterator]()
    try {
      for (;;) {
        const result = await stream.next()
        if (result.done === true) throw new Error("the reading stream ended")
        if (predicate(result.value)) return result.value
      }
    } finally {
      clearTimeout(timer)
      abort.abort()
      await stream.next()
    }
  }
  return {
    tracker,
    store,
    positions,
    logs,
    mains,
    actions,
    reads,
    warnings,
    actionViewCalls: () => actionViews,
    resetActionViewCalls: () => {
      actionViews = 0
    },
    snapshot: (): BotReadingSnapshot => tracker.snapshot(),
    view: (botId: string): BotReadingView | undefined => tracker.snapshot().bots[botId],
    waitFor,
    ready: (botId = "bot") => waitFor((snapshot) => snapshot.bots[botId]?.state === "ready"),
    failed: (botId = "bot") => waitFor((snapshot) => snapshot.bots[botId]?.state === "failed"),
    emit: (sessionId: string, event: Parameters<ReadingTracker["sessionEvent"]>[1]) =>
      tracker.sessionEvent(sessionId, event),
    rotate: (botId: string, next: BotMainRecord) => {
      mains.set(botId, [...(mains.get(botId) ?? []), next])
      publishBots()
    },
    removeBot: async (botId: string) => {
      mains.delete(botId)
      publishBots()
      await store.purge((id) => mains.has(id))
    },
    changeAction: (action: ConnectorActionView) => {
      actions.set(action.id, action)
      for (const listener of [...actionListeners]) listener(action)
    },
    setAvailable: (value: boolean) => {
      available = value
      for (const listener of [...historyListeners]) listener()
    },
    setFailure: (message: string | undefined) => {
      failure = message
    },
    setHook: (next: ((sessionId: string) => Promise<void>) | undefined) => {
      hook = next
    },
    flush: () => tracker.flush(),
  }
}
