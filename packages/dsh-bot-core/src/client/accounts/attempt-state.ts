import type { ConnectionAttemptView } from "../../shared/connections"

export const isLive = (attempt: ConnectionAttemptView) =>
  attempt.state.kind === "waiting" ||
  attempt.state.kind === "exchanging" ||
  attempt.state.kind === "step" ||
  attempt.state.kind === "submitting"
