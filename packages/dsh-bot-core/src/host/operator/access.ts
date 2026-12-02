import type { BotManagedSession } from "../../shared/managed-sessions"
import type { DshAccessPolicy, DshAccessRole } from "./dsh"

export const OPERATOR_SESSION_ACTIONS: readonly string[] = ["session/prompt"]

export const OPERATOR_SESSION_ROLE: DshAccessRole = {
  name: "dsh-bot:managed-session",
  resource: "session",
  actions: OPERATOR_SESSION_ACTIONS,
}

export const NOT_MANAGED = "not-managed-by-this-bot"

export interface BotAccessDeps {
  managed(botId: string): readonly BotManagedSession[]
}

export function createBotAccessPolicy(deps: BotAccessDeps): DshAccessPolicy {
  return {
    bindings: (principal) =>
      deps.managed(principal.botId).map((session) => ({
        role: OPERATOR_SESSION_ROLE,
        resource: { kind: "session", id: session.sessionId },
      })),
    explain: () => NOT_MANAGED,
  }
}
