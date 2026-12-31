import type { ConnectorActionView } from "../../shared/approvals"
import type { MainTimelinePosition } from "../../shared/main-view"
import type { BotReadingSnapshot, BotReadingView } from "../../shared/reading"
import type { LoggedEvent, SessionLog } from "../conversations/history"
import type { SessionLogReader } from "../conversations/tools"
import type { BotMainRecord } from "../registry"
import { createKeyedSerial } from "../serial"
import { storageClosed } from "../storage/lifetime"
import { countableOf, readingView, sameReadingView, unreadOf } from "./count"
import type { BotReadingRecord } from "./domain"
import { advanceCursor, appendEvent, emptyReadingLog, itemsOfLogs, type ReadingLog } from "./log"
import {
  advanceByOwners,
  advanceRead,
  cursorOfMark,
  markReadState,
  markUnreadState,
  type ReadingCursor,
  type ReadingState,
  resolveTimeMark,
  type TimedPosition,
} from "./record"
import type { ReadingStore } from "./store"

export interface ReadingHistory {
  reader(): SessionLogReader | undefined
  subscribe(listener: () => void): () => void
}

export interface ReadingActionSource {
  view(actionId: string): ConnectorActionView | undefined
  subscribe(listener: (action: ConnectorActionView) => void): () => void
}

export interface ReadingTrackerDeps {
  botIds(): readonly string[]
  mainsOf(botId: string): readonly BotMainRecord[] | undefined
  botOfMain(sessionId: string): string | undefined
  history: ReadingHistory
  actions: ReadingActionSource
  store: ReadingStore
  subscribeBots(listener: () => void): () => void
  now(): number
  warn(message: string): void
  readonly signal: AbortSignal
}

export interface ReadingTracker {
  snapshot(): BotReadingSnapshot
  watch(signal: AbortSignal): AsyncIterable<BotReadingSnapshot>
  acknowledge(botId: string, through: MainTimelinePosition, revision: number): Promise<void>
  markRead(botId: string): Promise<void>
  markUnread(botId: string): Promise<void>
  firstUnread(botId: string): MainTimelinePosition | undefined
  sessionEvent(sessionId: string, event: LoggedEvent): void
  flush(): Promise<void>
}

interface PendingEvent {
  readonly sessionId: string
  readonly event: LoggedEvent
}

interface BotState {
  readonly botId: string
  status: "loading" | "ready" | "failed"
  read: ReadingCursor
  asOf: ReadingCursor
  readTime: number | undefined
  asOfTime: number | undefined
  revision: number
  manual: boolean
  updatedAt: number
  logs: Map<string, ReadingLog>
  mains: readonly string[]
  pending: PendingEvent[]
  loading: Promise<void> | undefined
  missingRecord: boolean
  reload: boolean
  view: BotReadingView
  warned: boolean
}

type MainStep =
  | { readonly kind: "none" }
  | { readonly kind: "full" }
  | { readonly kind: "incremental"; readonly mains: readonly BotMainRecord[] }

const stateOf = (botId: string, record: BotReadingRecord | undefined, now: number): BotState => {
  const status = record === undefined ? "failed" : "loading"
  const read =
    record === undefined ? { cursor: { kind: "start" as const } } : cursorOfMark(record.read)
  const asOf =
    record === undefined ? { cursor: { kind: "start" as const } } : cursorOfMark(record.asOf)
  return {
    botId,
    status,
    read: read.cursor,
    asOf: asOf.cursor,
    readTime: read.time,
    asOfTime: asOf.time,
    revision: record?.revision ?? 0,
    manual: record?.manual ?? false,
    updatedAt: record?.updatedAt ?? now,
    logs: new Map(),
    mains: [],
    pending: [],
    loading: undefined,
    missingRecord: record === undefined,
    reload: false,
    view: { state: status },
    warned: false,
  }
}

const recordOf = (state: BotState): BotReadingRecord => ({
  read: state.read,
  asOf: state.asOf,
  revision: state.revision,
  manual: state.manual,
  updatedAt: state.updatedAt,
})

const readingStateOf = (state: BotState): ReadingState => ({
  read: state.read,
  asOf: state.asOf,
  revision: state.revision,
  manual: state.manual,
  updatedAt: state.updatedAt,
})

const applyReadingState = (state: BotState, next: ReadingState): void => {
  state.read = next.read
  state.asOf = next.asOf
  state.revision = next.revision
  state.manual = next.manual
  state.updatedAt = next.updatedAt
}

export function createReadingTracker(deps: ReadingTrackerDeps): ReadingTracker {
  const states = new Map<string, BotState>()
  const listeners = new Set<() => void>()
  const pendingSaves = new Set<Promise<void>>()
  const loads = createKeyedSerial<string>()

  const approvalPending = (actionId: string): boolean =>
    deps.actions.view(actionId)?.status.state === "pending"

  const mainsOf = (botId: string): readonly string[] =>
    (deps.mainsOf(botId) ?? []).map((main) => main.sessionId)

  const notify = (): void => {
    for (const listener of [...listeners]) listener()
  }

  const viewOf = (state: BotState): BotReadingView => {
    if (state.status !== "ready") return { state: state.status }
    return readingView(
      itemsOfLogs(state.logs, state.mains),
      state.read,
      state.mains,
      approvalPending,
      state.revision,
      state.manual,
    )
  }

  const refresh = (state: BotState): boolean => {
    const next = viewOf(state)
    if (sameReadingView(state.view, next)) return false
    state.view = next
    notify()
    return true
  }

  const setStatus = (state: BotState, status: BotState["status"]): void => {
    if (state.status === status) return
    state.status = status
    refresh(state)
  }

  const snapshot = (): BotReadingSnapshot => {
    const bots: Record<string, BotReadingView> = {}
    for (const botId of deps.botIds()) {
      const state = states.get(botId)
      bots[botId] = state === undefined ? { state: "failed" } : state.view
    }
    return { bots }
  }

  const persist = (state: BotState): Promise<void> => {
    const saved = deps.store.save(state.botId, recordOf(state)).catch((error: unknown) => {
      if (storageClosed(error)) return
      deps.warn(`bot-core: could not store the reading of bot "${state.botId}": ${String(error)}`)
    })
    pendingSaves.add(saved)
    void saved.then(() => {
      pendingSaves.delete(saved)
    })
    return saved
  }

  const applyEvent = (state: BotState, sessionId: string, event: LoggedEvent): boolean => {
    const log = state.logs.get(sessionId)
    if (log === undefined) return false
    if (event.seq <= log.cursor) return false
    const step = appendEvent(log, event)
    state.logs.set(sessionId, step.log)
    const itemsChanged = step.log.items !== log.items
    let recordChanged = false
    if (step.owners.length > 0) {
      const next = advanceByOwners(
        readingStateOf(state),
        step.owners,
        state.mains,
        state.asOfTime,
        deps.now(),
      )
      if (next !== undefined) {
        applyReadingState(state, next)
        recordChanged = true
      }
    }
    if (itemsChanged || recordChanged) refresh(state)
    return recordChanged
  }

  const applyPending = (state: BotState): boolean => {
    const remaining: PendingEvent[] = []
    const mains = new Set(state.mains)
    let recordChanged = false
    for (const pending of state.pending) {
      const { sessionId, event } = pending
      const log = state.logs.get(sessionId)
      if (log !== undefined) {
        if (event.seq > log.cursor && applyEvent(state, sessionId, event)) {
          recordChanged = true
        }
      } else if (mains.has(sessionId)) {
        remaining.push(pending)
      }
    }
    state.pending = remaining
    return recordChanged
  }

  const nextMains = (state: BotState, mains: readonly BotMainRecord[]): MainStep => {
    const loaded = [...state.logs.keys()]
    if (loaded.length === 0) return mains.length === 0 ? { kind: "none" } : { kind: "full" }
    const last = loaded.at(-1) as string
    const index = mains.findIndex((main) => main.sessionId === last)
    if (index === -1) return { kind: "full" }
    const start = index + 1 - loaded.length
    if (start < 0) return { kind: "full" }
    if (loaded.some((sessionId, offset) => mains[start + offset]?.sessionId !== sessionId)) {
      return { kind: "full" }
    }
    if (index === mains.length - 1) return { kind: "none" }
    return { kind: "incremental", mains: mains.slice(index + 1) }
  }

  const startIndex = (state: BotState, mains: readonly BotMainRecord[]): number => {
    const times = [state.readTime, state.asOfTime].filter(
      (value): value is number => value !== undefined,
    )
    if (times.length > 0) {
      const time = Math.min(...times)
      const index = mains.findIndex((main) => main.endedAt === undefined || main.endedAt > time)
      return index === -1 ? 0 : index
    }
    const read = state.read
    if (read.kind === "start") return 0
    const index = mains.findIndex((main) => main.sessionId === read.sessionId)
    return index === -1 ? 0 : index
  }

  const runLoad = async (state: BotState, mode: "full" | "incremental"): Promise<void> => {
    const reader = deps.history.reader()
    if (reader === undefined) {
      setStatus(state, "loading")
      return
    }
    const mains = deps.mainsOf(state.botId) ?? []
    const step = nextMains(state, mains)
    let full = mode === "full" || state.status !== "ready"
    let loadMains: readonly BotMainRecord[] = []
    if (!full) {
      if (step.kind === "full") full = true
      else if (step.kind === "none") return
      else loadMains = step.mains
    }
    const start = startIndex(state, mains)
    if (full) loadMains = mains.slice(start)
    const logs = full ? new Map<string, ReadingLog>() : new Map(state.logs)
    const owners: TimedPosition[] = []
    const timeline: TimedPosition[] = []
    for (const main of loadMains) {
      let sessionLog: SessionLog | undefined
      try {
        sessionLog = await reader(main.sessionId, deps.signal)
      } catch (error) {
        if (deps.signal.aborted) return
        if (!state.warned) {
          state.warned = true
          deps.warn(
            `bot-core: could not read the Main session "${main.sessionId}" of bot "${state.botId}": ${String(error)}`,
          )
        }
        setStatus(state, "failed")
        return
      }
      if (deps.signal.aborted) return
      let log = emptyReadingLog(main.sessionId)
      if (sessionLog !== undefined) {
        for (const event of sessionLog.events) {
          if (event.seq < sessionLog.inheritedEventCount) {
            log = advanceCursor(log, event.seq)
            continue
          }
          if (main.endedAt !== undefined && event.time > main.endedAt) break
          const appended = appendEvent(log, event)
          log = appended.log
          owners.push(...appended.owners)
          timeline.push(...appended.timeline)
        }
      }
      logs.set(main.sessionId, log)
    }
    const asOfTime = state.asOfTime
    let recordChanged = false
    if (full && (state.readTime !== undefined || state.asOfTime !== undefined)) {
      const fallback = mains[start]?.sessionId ?? mains.at(-1)?.sessionId
      if (fallback !== undefined) {
        if (state.readTime !== undefined) {
          state.read = resolveTimeMark(state.readTime, timeline, fallback)
        }
        if (state.asOfTime !== undefined) {
          state.asOf = resolveTimeMark(state.asOfTime, timeline, fallback)
        }
        state.readTime = undefined
        state.asOfTime = undefined
        recordChanged = true
      }
    }
    if (owners.length > 0) {
      const next = advanceByOwners(
        readingStateOf(state),
        owners,
        mains.map((main) => main.sessionId),
        asOfTime,
        deps.now(),
      )
      if (next !== undefined) {
        applyReadingState(state, next)
        recordChanged = true
      }
    }
    state.logs = logs
    state.mains = mains.map((main) => main.sessionId)
    state.warned = false
    state.status = "ready"
    refresh(state)
    if (applyPending(state)) recordChanged = true
    if (recordChanged) await persist(state)
  }

  const startLoad = (state: BotState, mode: "full" | "incremental"): void => {
    if (state.loading !== undefined) {
      state.reload = true
      return
    }
    let resolveDone: () => void = () => {}
    const done = new Promise<void>((resolve) => {
      resolveDone = resolve
    })
    state.loading = done
    const run = async (): Promise<void> => {
      try {
        let nextMode = mode
        for (;;) {
          state.reload = false
          await runLoad(state, nextMode)
          if (deps.signal.aborted) return
          if (state.status !== "ready") return
          const mains = deps.mainsOf(state.botId) ?? []
          const step = nextMains(state, mains)
          if (step.kind === "none" && !state.reload) return
          nextMode = step.kind === "full" ? "full" : "incremental"
        }
      } catch (error) {
        if (!state.warned) {
          state.warned = true
          deps.warn(`bot-core: could not read the Main of bot "${state.botId}": ${String(error)}`)
        }
        setStatus(state, "failed")
      } finally {
        if (state.loading === done) state.loading = undefined
        resolveDone()
      }
    }
    void loads.run("reading", run)
  }

  const sync = (): void => {
    const ids = deps.botIds()
    const known = new Set(ids)
    let changed = false
    for (const botId of [...states.keys()]) {
      if (!known.has(botId)) {
        states.delete(botId)
        changed = true
      }
    }
    for (const botId of ids) {
      const mains = deps.mainsOf(botId) ?? []
      const mainIds = mains.map((main) => main.sessionId)
      let state = states.get(botId)
      if (state === undefined) {
        state = stateOf(botId, deps.store.get(botId), deps.now())
        state.mains = mainIds
        states.set(botId, state)
        changed = true
        if (!state.missingRecord) startLoad(state, "full")
        continue
      }
      if (state.missingRecord) {
        const record = deps.store.get(botId)
        if (record !== undefined) {
          const next = stateOf(botId, record, deps.now())
          next.pending = state.pending
          next.mains = mainIds
          states.set(botId, next)
          changed = true
          startLoad(next, "full")
          continue
        }
      }
      if (
        state.mains.length !== mainIds.length ||
        state.mains.some((sessionId, index) => sessionId !== mainIds[index])
      ) {
        state.mains = mainIds
        refresh(state)
      }
      if (state.status === "ready") {
        const step = nextMains(state, mains)
        if (step.kind === "full") startLoad(state, "full")
        else if (step.kind === "incremental") startLoad(state, "incremental")
      } else if (state.status === "loading" && deps.history.reader() !== undefined) {
        startLoad(state, "full")
      }
    }
    if (changed) notify()
  }

  const historyChanged = (): void => {
    for (const state of states.values()) {
      if (state.status === "loading" && deps.history.reader() !== undefined) {
        startLoad(state, "full")
      }
    }
  }

  const readyState = async (botId: string): Promise<BotState> => {
    const state = states.get(botId)
    if (state === undefined) throw new Error(`bot "${botId}" does not exist`)
    while (state.loading !== undefined) await state.loading
    if (state.missingRecord) throw new Error(`bot "${botId}" has no reading record`)
    if (state.status !== "ready") throw new Error(`the reading of bot "${botId}" is not ready`)
    return state
  }

  const acknowledge = async (
    botId: string,
    through: MainTimelinePosition,
    revision: number,
  ): Promise<void> => {
    const mains = deps.mainsOf(botId)
    if (mains === undefined) throw new Error(`bot "${botId}" does not exist`)
    if (!mains.some((main) => main.sessionId === through.sessionId)) {
      throw new Error(`"${through.sessionId}" is not one of the bot's Mains`)
    }
    const state = await readyState(botId)
    if (revision !== state.revision) return
    const next = advanceRead(readingStateOf(state), through, state.mains, deps.now())
    if (next === undefined) return
    applyReadingState(state, next)
    refresh(state)
    await persist(state)
  }

  const markRead = async (botId: string): Promise<void> => {
    const state = await readyState(botId)
    const items = itemsOfLogs(state.logs, state.mains)
    const last = countableOf(items, approvalPending).at(-1)
    if (last === undefined) return
    const next = markReadState(readingStateOf(state), last, state.mains, deps.now())
    if (next === undefined) return
    applyReadingState(state, next)
    refresh(state)
    await persist(state)
  }

  const markUnread = async (botId: string): Promise<void> => {
    const state = await readyState(botId)
    const items = itemsOfLogs(state.logs, state.mains)
    const countable = countableOf(items, approvalPending)
    if (countable.length === 0) return
    if (unreadOf(items, state.read, state.mains, approvalPending).length > 0) return
    const target = countable.at(-1) as (typeof countable)[number]
    const current = state.mains.at(-1)
    if (current === undefined) return
    const log = state.logs.get(current)
    if (log === undefined) return
    const tail = { sessionId: current, seq: Math.max(log.cursor, 0) }
    const next = markUnreadState(readingStateOf(state), target, tail, deps.now())
    applyReadingState(state, next)
    refresh(state)
    await persist(state)
  }

  const sessionEvent = (sessionId: string, event: LoggedEvent): void => {
    const botId = deps.botOfMain(sessionId)
    if (botId === undefined) return
    let state = states.get(botId)
    if (state === undefined) {
      sync()
      state = states.get(botId)
      if (state === undefined) return
    }
    if (state.missingRecord) {
      const record = deps.store.get(botId)
      if (record === undefined) return
      const next = stateOf(botId, record, deps.now())
      next.pending = state.pending
      next.mains = mainsOf(botId)
      states.set(botId, next)
      state = next
      notify()
      startLoad(state, "full")
    }
    if (state.status === "failed") {
      state.pending.push({ sessionId, event })
      startLoad(state, "full")
      return
    }
    if (state.loading !== undefined || state.status === "loading") {
      state.pending.push({ sessionId, event })
      if (state.loading === undefined) startLoad(state, "full")
      return
    }
    const log = state.logs.get(sessionId)
    if (log !== undefined) {
      if (event.seq <= log.cursor) return
      if (applyEvent(state, sessionId, event)) void persist(state)
      return
    }
    if (state.mains.includes(sessionId)) {
      state.pending.push({ sessionId, event })
      startLoad(state, "incremental")
    }
  }

  const firstUnread = (botId: string): MainTimelinePosition | undefined => {
    const state = states.get(botId)
    if (state === undefined || state.status !== "ready") return undefined
    const first = unreadOf(
      itemsOfLogs(state.logs, state.mains),
      state.read,
      state.mains,
      approvalPending,
    )[0]
    return first === undefined ? undefined : { sessionId: first.sessionId, seq: first.seq }
  }

  const watch = async function* (signal: AbortSignal): AsyncIterable<BotReadingSnapshot> {
    let dirty = true
    let wake: (() => void) | undefined
    const listener = () => {
      dirty = true
      wake?.()
    }
    listeners.add(listener)
    const onAbort = () => wake?.()
    signal.addEventListener("abort", onAbort)
    try {
      while (!signal.aborted) {
        if (dirty) {
          dirty = false
          yield snapshot()
        } else {
          await new Promise<void>((resolve) => {
            wake = resolve
          })
        }
        wake = undefined
      }
    } finally {
      listeners.delete(listener)
      signal.removeEventListener("abort", onAbort)
    }
  }

  const offs = [
    deps.subscribeBots(sync),
    deps.history.subscribe(historyChanged),
    deps.actions.subscribe((action) => {
      const state = states.get(action.botId)
      if (state !== undefined) refresh(state)
    }),
  ]
  if (deps.signal.aborted) {
    for (const off of offs) off()
  } else {
    deps.signal.addEventListener(
      "abort",
      () => {
        for (const off of offs) off()
      },
      { once: true },
    )
  }
  sync()

  return {
    snapshot,
    watch,
    acknowledge,
    markRead,
    markUnread,
    firstUnread,
    sessionEvent,
    flush: async () => {
      while (pendingSaves.size > 0) {
        await Promise.all([...pendingSaves])
      }
    },
  }
}
