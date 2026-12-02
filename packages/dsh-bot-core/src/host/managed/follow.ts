import type { BotInteraction } from "../../shared/interactions"
import type { BotManagedSession } from "../../shared/managed-sessions"
import { endedTurnOf, type SessionEventLike, type TurnEndReason } from "../channels/feed"
import { presentationOf } from "../channels/presented"
import type { PeerNoticeOrigin } from "../notices/outbox"
import { GOAL_CHANGE_EVENT, goalEndOf } from "./goal-ends"
import { createInFlight } from "./in-flight"
import type { GoalEnd, SessionNoticeEvent } from "./notice"

export interface ManagedFollowDeps {
  managed(sessionId: string): BotManagedSession | undefined
  peerOrigin(sessionId: string): PeerNoticeOrigin | undefined
  tell(
    session: BotManagedSession,
    event: SessionNoticeEvent,
    origin: PeerNoticeOrigin | undefined,
  ): void
}

export interface ManagedFollow {
  sessionEvent(sessionId: string, event: SessionEventLike): void
  opened(sessionId: string, interaction: BotInteraction): void
  stopping(sessionId: string): void
  ownGoalChange<T>(sessionId: string, change: () => Promise<T>): Promise<T>
}

interface TurnPresented {
  readonly turn: number
  readonly count: number
}

export function createManagedFollow(deps: ManagedFollowDeps): ManagedFollow {
  const stopped = new Set<string>()
  const presented = new Map<string, TurnPresented>()
  const openTurns = new Set<string>()
  const goalEnds = new Map<string, GoalEnd>()
  const ownGoalChanges = createInFlight()
  const originOf = (session: BotManagedSession) =>
    session.target.kind === "bot" ? deps.peerOrigin(session.sessionId) : undefined

  const record = (sessionId: string, event: SessionEventLike) => {
    const presentation = presentationOf(event)
    if (presentation === undefined || deps.managed(sessionId) === undefined) return
    const held = presented.get(sessionId)
    const count = held?.turn === presentation.turn ? held.count : 0
    presented.set(sessionId, {
      turn: presentation.turn,
      count: count + presentation.files.length,
    })
  }

  const takePresented = (sessionId: string, turn: number): number | undefined => {
    const held = presented.get(sessionId)
    presented.delete(sessionId)
    return held?.turn === turn && held.count > 0 ? held.count : undefined
  }

  const goalChanged = (sessionId: string, event: SessionEventLike) => {
    if (ownGoalChanges.has(sessionId)) return
    const goal = goalEndOf(event)
    const session = deps.managed(sessionId)
    if (goal === undefined || session === undefined) return
    if (openTurns.has(sessionId)) {
      goalEnds.set(sessionId, goal)
      return
    }
    deps.tell(session, { kind: "goal", goal }, originOf(session))
  }

  const turnEnded = (sessionId: string, event: SessionEventLike) => {
    const data = event.data as { readonly turn: number; readonly reason: TurnEndReason }
    openTurns.delete(sessionId)
    const files = takePresented(sessionId, data.turn)
    const goal = goalEnds.get(sessionId)
    goalEnds.delete(sessionId)
    const ownStop = stopped.delete(sessionId)
    const session = deps.managed(sessionId)
    if (session === undefined) return
    const turn = endedTurnOf(data.reason)
    if (turn === undefined || turn.phase === "started") return
    if (turn.phase === "cancelled" && ownStop) return
    deps.tell(
      session,
      {
        kind: "turn",
        turn,
        ...(goal === undefined ? {} : { goal }),
        ...(files === undefined ? {} : { presented: files }),
      },
      originOf(session),
    )
  }

  return {
    sessionEvent(sessionId, event) {
      record(sessionId, event)
      switch (event.type) {
        case "turn/start":
          openTurns.add(sessionId)
          return
        case GOAL_CHANGE_EVENT:
          goalChanged(sessionId, event)
          return
        case "turn/end":
          turnEnded(sessionId, event)
          return
      }
    },
    opened(sessionId, interaction) {
      if (interaction.kind === "approval") return
      const session = deps.managed(sessionId)
      if (session === undefined) return
      deps.tell(
        session,
        {
          kind: "waiting",
          interaction: interaction.kind,
          answerer: session.answerer,
        },
        originOf(session),
      )
    },
    stopping(sessionId) {
      stopped.add(sessionId)
    },
    ownGoalChange: (sessionId, change) => ownGoalChanges.during(sessionId, change),
  }
}
