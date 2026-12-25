import type { ReactNode } from "react"
import type { BotManagedSessionsSnapshot } from "../../shared/managed-sessions"
import type { SessionListState } from "../dsh/context"
import type { PendingInteraction, SessionReference } from "../dsh/session"
import type { MainBinding } from "../main-session"
import type { Observable } from "../observable"
import { createElementSeats, type ElementSeats } from "../seats"
import type { BotsState } from "../session-classification"
import { createManagedWaitCards, type ManagedWaitCards } from "./card-model"
import { createManagedWaitModels, type ManagedWaitModels } from "./model"
import type { ManagedWaitHold } from "./session"

export const MANAGED_WAIT_CARD_SLOT = "bot-core.managed-wait.card"

export interface ManagedWaitFace {
  readonly bots: Observable<BotsState>
  readonly binding: Observable<MainBinding>
  readonly models: ManagedWaitModels
  readonly seats: ElementSeats
  readonly cards: ManagedWaitCards
  openSession(sessionId: string): void
  holdSession(sessionId: string): ManagedWaitHold
  openWorkspace(workspaceId: string, adopt: (sessionId: string) => void): Promise<void>
}

export interface ManagedWaitSessionProviderProps {
  readonly session?: SessionReference | undefined
  readonly children: ReactNode
}

export type ManagedWaitSessionProvider = (props: ManagedWaitSessionProviderProps) => ReactNode

export type RenderManagedWaitSlot = (key: typeof MANAGED_WAIT_CARD_SLOT, owner: object) => ReactNode

export interface ManagedWaitFaceSources {
  readonly bots: Observable<BotsState>
  readonly binding: Observable<MainBinding>
  readonly managed: Observable<BotManagedSessionsSnapshot>
  readonly pending: Observable<ReadonlyMap<string, PendingInteraction>>
  readonly sessions: Observable<SessionListState>
  holdSession(sessionId: string): ManagedWaitHold
  openSession(sessionId: string): void
  openWorkspace(workspaceId: string, adopt: (sessionId: string) => void): Promise<void>
}

export function createManagedWaitFace(sources: ManagedWaitFaceSources): ManagedWaitFace {
  const models = createManagedWaitModels({
    bots: sources.bots,
    managed: sources.managed,
    pending: sources.pending,
    sessions: sources.sessions,
  })
  const seats = createElementSeats()
  const cards = createManagedWaitCards({
    waits: (botId) => models.of(botId),
    seats,
    holdSession: sources.holdSession,
  })
  return {
    bots: sources.bots,
    binding: sources.binding,
    models,
    seats,
    cards,
    openSession: sources.openSession,
    holdSession: sources.holdSession,
    openWorkspace: sources.openWorkspace,
  }
}
