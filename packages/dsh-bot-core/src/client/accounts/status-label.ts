import type { ConnectionMethod, ConnectionStatus } from "../../shared/connections"
import type { MessageKey } from "../i18n"
import type { PillTone } from "../ui/StatusPill"

export const STATUS_TONES: Readonly<Record<ConnectionStatus, PillTone>> = {
  active: "success",
  "needs-reauth": "warning",
  revoked: "warning",
  error: "danger",
}

export function statusLabelOf(status: ConnectionStatus, method: ConnectionMethod): MessageKey {
  switch (status) {
    case "active":
      return "connections.status.active"
    case "needs-reauth":
      return reauthLabelOf(method)
    case "revoked":
      return "connections.status.revoked"
    case "error":
      return "connections.status.error"
  }
}

function reauthLabelOf(method: ConnectionMethod): MessageKey {
  switch (method) {
    case "oauth":
    case "managed":
      return "connections.status.needs-reauth"
    case "credential":
    case "secret":
      return "connections.status.needs-key"
  }
}

export function reconnectLabelOf(method: ConnectionMethod): MessageKey {
  switch (method) {
    case "oauth":
    case "managed":
      return "connections.reconnect"
    case "credential":
    case "secret":
      return "connections.reenter"
  }
}
