import { useState } from "react"
import type { ConnectorDecision, ConnectorDecisionResult } from "../../shared/connectors"
import type { Translate } from "../types"
import type { DecisionOutcome } from "./actions-model"

export interface Decision {
  readonly busy: ConnectorDecision | undefined
  readonly error: string | undefined
  run(actionId: string, decision: ConnectorDecision): Promise<void>
}

function refusalKey(result: Extract<ConnectorDecisionResult, { accepted: false }>): string {
  return `approvals.refused.${result.reason}`
}

export function useDecision(
  t: Translate,
  decide: (actionId: string, decision: ConnectorDecision) => Promise<DecisionOutcome>,
): Decision {
  const [busy, setBusy] = useState<ConnectorDecision | undefined>(undefined)
  const [error, setError] = useState<string | undefined>(undefined)
  return {
    busy,
    error,
    async run(actionId, decision) {
      setBusy(decision)
      setError(undefined)
      const outcome = await decide(actionId, decision)
      setBusy(undefined)
      if (outcome.kind === "unreachable") {
        setError(t("approvals.refused.unreachable", { message: outcome.message }))
      } else if (!outcome.result.accepted && outcome.result.reason !== "settled") {
        setError(t(refusalKey(outcome.result)))
      }
    },
  }
}
