import type { EscalationRequest, Permission } from "@loutres/dsh-connectors/contract"

export interface BotEscalationDeps {
  readonly peerTurn: (sessionId: string) => unknown
}

export function createBotEscalation(deps: BotEscalationDeps) {
  return (request: EscalationRequest): Permission => {
    if (request.sessionId !== undefined && deps.peerTurn(request.sessionId) !== undefined) {
      return "ask"
    }
    return request.permission
  }
}
