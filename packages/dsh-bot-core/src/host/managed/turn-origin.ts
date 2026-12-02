import type { BotManagedSession } from "../../shared/managed-sessions"
import type { PeerNoticeOrigin } from "../notices/outbox"
import { type PartyTurn, peerDerived } from "../turns/parties"

export interface TurnsTrackedDeps {
  botOfSession(sessionId: string): string | undefined
  managed(sessionId: string): BotManagedSession | undefined
  rootOf(sessionId: string): string
}

export function turnsTracked(deps: TurnsTrackedDeps): (sessionId: string) => boolean {
  return (sessionId) =>
    deps.botOfSession(sessionId) !== undefined || deps.managed(deps.rootOf(sessionId)) !== undefined
}

export function noticeOriginOf(turn: PartyTurn | undefined): PeerNoticeOrigin | undefined {
  if (!peerDerived(turn)) return undefined
  return { peerMessages: turn === undefined ? [] : turn.peerMessages }
}
