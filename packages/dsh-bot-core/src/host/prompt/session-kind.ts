import type { BotSessionKind } from "../../internal"

export interface KindAgent {
  readonly id: string
  readonly session: { readonly header: { readonly parentSession?: string | undefined } }
}

export interface SessionKindDeps {
  isMain(botId: string, sessionId: string): boolean
  isScheduleRun(botId: string, sessionId: string): boolean
  isRecorded(botId: string, sessionId: string): boolean
  reviewed(botId: string, sessionId: string): BotSessionKind | undefined
  curating(botId: string, sessionId: string): boolean
  isStartedByMain(botId: string, sessionId: string): boolean
}

export function recordedKindOf(
  deps: SessionKindDeps,
  botId: string,
  agent: KindAgent,
): BotSessionKind | undefined {
  if (deps.curating(botId, agent.id)) return "curator"
  const reviewed = deps.reviewed(botId, agent.id)
  if (reviewed !== undefined) return reviewed
  if (agent.session.header.parentSession !== undefined) return "subagent"
  if (deps.isMain(botId, agent.id)) return "main"
  if (deps.isScheduleRun(botId, agent.id)) return "schedule"
  if (deps.isStartedByMain(botId, agent.id)) return "delegated"
  if (deps.isRecorded(botId, agent.id)) return "web"
  return undefined
}

export function sessionKindOf(
  deps: SessionKindDeps,
  botId: string,
  agent: KindAgent,
): BotSessionKind {
  const kind = recordedKindOf(deps, botId, agent)
  if (kind === undefined) {
    throw new Error(`session "${agent.id}" is not recorded as a session of bot "${botId}"`)
  }
  return kind
}

export type SessionCaller =
  | { readonly kind: BotSessionKind; readonly sessionId: string }
  | { readonly kind: "refused"; readonly reason: string }

export interface SessionCallerDeps<A extends KindAgent> {
  current(botId: string, token: string): boolean
  agent(agentId: string): A | undefined
  botOf(agent: A): string | undefined
  reviewing(agentId: string): boolean
  kind: SessionKindDeps
}

export const REVIEW_CALLER = "a background skill review runs skill_manage only"

export const STALE_REVISION =
  "this preset revision of the bot is no longer the registered one; start a new turn"

export function createSessionCaller<A extends KindAgent>(deps: SessionCallerDeps<A>) {
  return (botId: string, token: string, agentId: string, tool: string): SessionCaller => {
    if (!deps.current(botId, token)) return { kind: "refused", reason: STALE_REVISION }
    if (deps.reviewing(agentId)) return { kind: "refused", reason: REVIEW_CALLER }
    const agent = deps.agent(agentId)
    const kind =
      agent === undefined || deps.botOf(agent) !== botId
        ? undefined
        : recordedKindOf(deps.kind, botId, agent)
    return kind === undefined
      ? { kind: "refused", reason: `${tool} runs only in a session of this bot` }
      : { kind, sessionId: agentId }
  }
}
