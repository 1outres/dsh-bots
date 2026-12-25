import type { SessionReference } from "../dsh/session"
import { createStore, type Observable } from "../observable"
import type { ElementSeats } from "../seats"
import type { ManagedWaitHold } from "./session"
import type { WaitPanelState } from "./waits"

export interface ManagedWaitCardState {
  readonly sessionId: string
  readonly reference: SessionReference
}

export interface ManagedWaitCardModel extends Observable<ManagedWaitCardState | undefined> {}

export interface ManagedWaitCards {
  of(botId: string): ManagedWaitCardModel
}

export interface ManagedWaitCardSources {
  readonly waits: (botId: string) => Observable<WaitPanelState>
  readonly seats: ElementSeats
  readonly holdSession: (sessionId: string) => ManagedWaitHold
}

interface HeldSession {
  readonly sessionId: string
  readonly hold: ManagedWaitHold
}

export function createManagedWaitCardModel(
  waits: Observable<WaitPanelState>,
  seats: ElementSeats,
  holdSession: (sessionId: string) => ManagedWaitHold,
): ManagedWaitCardModel {
  const store = createStore<ManagedWaitCardState | undefined>(undefined)
  let current: HeldSession | undefined
  let followers = 0
  let stops: readonly (() => void)[] = []
  const release = () => {
    if (current === undefined) return
    current.hold.release()
    current = undefined
    store.set(undefined)
  }
  const wantedSession = (): string | undefined => {
    const state = waits.getSnapshot()
    const expanded =
      state.expanded === undefined
        ? undefined
        : state.waits.find((wait) => wait.sessionId === state.expanded)
    if (expanded === undefined) return undefined
    return seats.getSnapshot()[expanded.sessionId] === undefined ? undefined : expanded.sessionId
  }
  const sync = () => {
    const wanted = wantedSession()
    if (wanted === undefined) {
      release()
      return
    }
    if (current?.sessionId === wanted) {
      if (store.getSnapshot()?.sessionId !== wanted) {
        store.set({ sessionId: wanted, reference: current.hold.reference })
      }
      return
    }
    release()
    const hold = holdSession(wanted)
    current = { sessionId: wanted, hold }
    store.set({ sessionId: wanted, reference: hold.reference })
  }
  const start = () => {
    sync()
    stops = [waits.subscribe(sync), seats.subscribe(sync)]
    sync()
  }
  const stop = () => {
    for (const dispose of stops) dispose()
    stops = []
    release()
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
  }
}

export function createManagedWaitCards(sources: ManagedWaitCardSources): ManagedWaitCards {
  const models = new Map<string, ManagedWaitCardModel>()
  return {
    of(botId) {
      const existing = models.get(botId)
      if (existing !== undefined) return existing
      const model = createManagedWaitCardModel(
        sources.waits(botId),
        sources.seats,
        sources.holdSession,
      )
      models.set(botId, model)
      return model
    },
  }
}
