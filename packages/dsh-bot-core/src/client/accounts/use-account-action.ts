import { useState } from "react"
import type { ConnectorText } from "../../shared/connectors"
import type { Translate } from "../types"
import { accountsFailureText } from "./accounts-failure"

export interface AccountAction {
  readonly busy: boolean
  readonly error: string | null
  run(work: () => Promise<unknown>): Promise<void>
  fail(message: string): void
}

export function useAccountAction(
  t: Translate,
  text: (text: ConnectorText) => string,
): AccountAction {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  return {
    busy,
    error,
    async run(work) {
      setBusy(true)
      setError(null)
      try {
        await work()
      } catch (cause) {
        setError(accountsFailureText(t, text, cause))
      } finally {
        setBusy(false)
      }
    },
    fail: setError,
  }
}
