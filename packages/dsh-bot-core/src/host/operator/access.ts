import type { BotManagedSession } from "../../shared/managed-sessions"
import type { DshAccessBinding, DshAccessPolicy, DshAccessRole } from "./dsh"
import type { BotPrincipal } from "./principal"

export const OPERATOR_SESSION_ACTIONS: readonly string[] = [
  "session/prompt",
  "session/updateQueue",
  "session/fork",
  "session/rename",
  "workspace/archiveSession",
  "workspace/unarchiveSession",
  "goals/create",
  "goals/edit",
  "goals/pause",
  "goals/resume",
  "goals/complete",
  "goals/clear",
  "commands/execute",
]

export const OPERATOR_SUBAGENT_ACTIONS: readonly string[] = [
  "subagents/prompt",
  "subagents/interruptByUser",
]

export const OPERATOR_SESSION_ROLE: DshAccessRole = {
  name: "dsh-bot:managed-session",
  resource: "session",
  actions: OPERATOR_SESSION_ACTIONS,
}

export const OPERATOR_SUBAGENT_ROLE: DshAccessRole = {
  name: "dsh-bot:managed-subagent",
  resource: "session",
  actions: OPERATOR_SUBAGENT_ACTIONS,
}

export const NOT_MANAGED = "not-managed-by-this-bot"

export interface BotAccessDeps {
  managed(botId: string): readonly BotManagedSession[]
  descendants(rootId: string): readonly string[]
  approved(botId: string): boolean
}

const binding = (role: DshAccessRole, id: string): DshAccessBinding => ({
  role,
  resource: { kind: "session", id },
})

export function createBotAccessPolicy(deps: BotAccessDeps): DshAccessPolicy {
  const reaches = (principal: BotPrincipal, session: BotManagedSession) =>
    session.target.kind === "bot" || principal.via === "main" || deps.approved(principal.botId)
  return {
    bindings: (principal) =>
      deps
        .managed(principal.botId)
        .filter((session) => reaches(principal, session))
        .flatMap((session) => [
          binding(OPERATOR_SESSION_ROLE, session.sessionId),
          ...deps.descendants(session.sessionId).map((id) => binding(OPERATOR_SUBAGENT_ROLE, id)),
        ]),
    explain: () => NOT_MANAGED,
  }
}
