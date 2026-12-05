import type { ConnectorReadiness } from "../../shared/connectors"
import type { MessageKey } from "../i18n"

export const READINESS_LABEL: Readonly<Record<ConnectorReadiness["state"], MessageKey>> = {
  disabled: "connectors.state.disabled",
  unavailable: "connectors.state.unavailable",
  preparing: "connectors.state.preparing",
  ready: "connectors.state.ready",
  failed: "connectors.state.failed",
}
