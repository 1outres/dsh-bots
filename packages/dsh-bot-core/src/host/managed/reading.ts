import type { SessionLog } from "../conversations/history"
import type { TranscriptMessage } from "../spoken-messages"
import { progressOf } from "./activity"
import { presentedIn } from "./deliverables"
import type { SessionGoal, SessionHead } from "./head"
import {
  type ObservedGoal,
  type ObservedPressure,
  type ObservedSession,
  observedSessionOf,
} from "./observed"
import { queueOf } from "./queue"
import { figuresOf } from "./stats"
import { hasSession, type SessionSubagent, subagentsOf } from "./subagents"

export interface SessionSourcesDeps {
  messages(sessionId: string): Promise<readonly TranscriptMessage[]>
  log(sessionId: string): Promise<SessionLog>
  projections(sessionId: string): Promise<unknown>
  pressure(sessionId: string): Promise<ObservedPressure | undefined>
  found(rootId: string, sessionIds: readonly string[]): void
  now(): number
  running(sessionId: string): boolean
}

export interface SessionSources {
  messages(sessionId: string): Promise<readonly TranscriptMessage[]>
  log(sessionId: string): Promise<SessionLog>
  pressure(sessionId: string): Promise<ObservedPressure | undefined>
  observe(sessionId: string): Promise<ObservedSession>
  subagents(rootId: string, root: ObservedSession): Promise<readonly SessionSubagent[] | undefined>
  head(
    botId: string,
    sessionId: string,
    observed: ObservedSession,
    subagents: readonly SessionSubagent[] | undefined,
  ): Promise<SessionHead>
}

function goalOf(observed: ObservedGoal): SessionGoal {
  const { goal, roundsStarted } = observed
  return {
    id: goal.id,
    revision: goal.revision,
    objective: goal.objective,
    phase: goal.phase,
    ...(goal.blockedReason === undefined ? {} : { blockedReason: goal.blockedReason.message }),
    rounds: roundsStarted,
    maxRounds: goal.maxGoalRounds,
  }
}

export function createSessionSources(deps: SessionSourcesDeps): SessionSources {
  const observe = async (sessionId: string) => observedSessionOf(await deps.projections(sessionId))
  return {
    messages: (sessionId) => deps.messages(sessionId),
    log: (sessionId) => deps.log(sessionId),
    pressure: (sessionId) => deps.pressure(sessionId),
    observe,
    async subagents(rootId, root) {
      if (root.catalog === undefined) return undefined
      const rows = await subagentsOf(observe, rootId, root.catalog, {
        now: deps.now(),
        running: (sessionId) => deps.running(sessionId),
      })
      deps.found(
        rootId,
        rows.filter(hasSession).map((row) => row.sessionId),
      )
      return rows
    },
    async head(botId, sessionId, observed, subagents) {
      const [log, pressure] = await Promise.all([deps.log(sessionId), deps.pressure(sessionId)])
      const progress = progressOf(log.events)
      const { stats, modelSelection, goal, inbox } = observed
      return {
        ...(progress === undefined ? {} : { progress }),
        ...(inbox === undefined ? {} : { queue: queueOf(inbox, botId) }),
        figures: figuresOf({
          ...(stats === undefined ? {} : { stats }),
          ...(modelSelection === undefined ? {} : { modelSelection }),
          ...(pressure === undefined ? {} : { pressure }),
        }),
        ...(goal === undefined || goal === null ? {} : { goal: goalOf(goal) }),
        ...(subagents === undefined ? {} : { subagents }),
        presented: presentedIn(log.events),
      }
    },
  }
}
