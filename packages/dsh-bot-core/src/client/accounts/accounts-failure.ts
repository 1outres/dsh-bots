import type { ConnectorText } from "../../shared/connectors"
import { ConnectionsError } from "../connections-model"
import { failureText } from "../settings/failure-text"
import type { Translate } from "../types"

export function accountsFailureText(
  t: Translate,
  text: (text: ConnectorText) => string,
  cause: unknown,
): string {
  return cause instanceof ConnectionsError && cause.failure.kind === "check"
    ? text(cause.failure.reason)
    : failureText(t, cause)
}
