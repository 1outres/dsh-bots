import type { BotManagedSessionsSnapshot } from "../../shared/managed-sessions"
import type { SessionListState } from "../dsh/context"
import type { PendingInteraction } from "../dsh/session"
import { createStore, type Observable } from "../observable"
import { type BotsState, snapshotOf } from "../session-classification"
import {
  clickWaitRow,
  EMPTY_WAIT_PANEL,
  managedWaitsOf,
  sameWaitPanel,
  type WaitPanelState,
  waitPanelOf,
} from "./waits"

export interface ManagedWaitModel extends Observable<WaitPanelState> {
  click(sessionId: string): void
}

export interface ManagedWaitSources {
  readonly bots: Observable<BotsState>
  readonly managed: Observable<BotManagedSessionsSnapshot>
  readonly pending: Observable<ReadonlyMap<string, PendingInteraction>>
  readonly sessions: Observable<SessionListState>
}

export interface ManagedWaitModels {
  of(botId: string): ManagedWaitModel
}

function readPanel(
  sources: ManagedWaitSources,
  botId: string,
  previous: WaitPanelState,
): WaitPanelState {
  const bot = snapshotOf(sources.bots.getSnapshot())?.bots.find(
    (candidate) => candidate.id === botId,
  )
  const waits =
    bot === undefined
      ? EMPTY_WAIT_PANEL.waits
      : managedWaitsOf(
          botId,
          bot.mainSessionId,
          sources.managed.getSnapshot(),
          sources.pending.getSnapshot(),
          sources.sessions.getSnapshot(),
          previous.waits,
        )
  return waitPanelOf(previous, waits)
}

export function createManagedWaitModel(
  sources: ManagedWaitSources,
  botId: string,
): ManagedWaitModel {
  const store = createStore<WaitPanelState>(
    readPanel(sources, botId, EMPTY_WAIT_PANEL),
    sameWaitPanel,
  )
  const sync = () => store.set(readPanel(sources, botId, store.getSnapshot()))
  let followers = 0
  let stops: readonly (() => void)[] = []
  const start = () => {
    sync()
    stops = [
      sources.bots.subscribe(sync),
      sources.managed.subscribe(sync),
      sources.pending.subscribe(sync),
      sources.sessions.subscribe(sync),
    ]
    sync()
  }
  const stop = () => {
    for (const dispose of stops) dispose()
    stops = []
  }
  return {
    getSnapshot: store.getSnapshot,
    subscribe(listener) {
      const off = store.subscribe(listener)
      followers += 1
      if (followers === 1) start()
      return () => {
        off()
        followers -= 1
        if (followers === 0) stop()
      }
    },
    click(sessionId) {
      store.set(clickWaitRow(store.getSnapshot(), sessionId))
    },
  }
}

export function createManagedWaitModels(sources: ManagedWaitSources): ManagedWaitModels {
  const models = new Map<string, ManagedWaitModel>()
  return {
    of(botId) {
      const existing = models.get(botId)
      if (existing !== undefined) return existing
      const model = createManagedWaitModel(sources, botId)
      models.set(botId, model)
      return model
    },
  }
}
