import type { ConnectionProviderReadiness, ConnectionStatus } from "../../shared/connections"

export const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : String(error)

export function notReadyReason(name: string, readiness: ConnectionProviderReadiness): string {
  switch (readiness.state) {
    case "ready":
      return `${name} is ready`
    case "preparing":
      return `${name} is not ready: it is being prepared`
    case "failed":
      return `${name} is not ready: ${readiness.reason}`
  }
}

export function statusProblem(
  account: string,
  status: Exclude<ConnectionStatus, "active">,
  reason: string | undefined,
): string {
  const why = reason === undefined ? "" : `: ${reason}`
  switch (status) {
    case "needs-reauth":
      return `${account} must be signed in again by the user in the bot's Connectors settings${why}`
    case "revoked":
      return `the access of ${account} was revoked; the user must sign it in again in the bot's Connectors settings${why}`
    case "error":
      return `${account} cannot be used now${why}`
  }
}
