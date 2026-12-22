import type { MessageKey } from "../i18n"

const FAILURE_KEYS: Readonly<Record<string, MessageKey>> = {
  TOOL_REGISTRY_UNAVAILABLE: "mainView.turnFailure.dshRestart",
  MAX_TOKENS: "mainView.turnFailure.maxTokens",
  BLOCKED: "mainView.turnFailure.blocked",
  CONTEXT_WINDOW_EXCEEDED: "mainView.turnFailure.context",
  QUOTA: "mainView.turnFailure.quota",
  ACCOUNT_QUOTA: "mainView.turnFailure.quota",
  RATE_LIMIT: "mainView.turnFailure.rateLimit",
  TIMEOUT: "mainView.turnFailure.modelConnection",
  TRANSPORT: "mainView.turnFailure.modelConnection",
  SERVER: "mainView.turnFailure.modelConnection",
  STREAM_CLOSED: "mainView.turnFailure.modelConnection",
  AUTH: "mainView.turnFailure.auth",
  MISSING_CREDENTIAL: "mainView.turnFailure.auth",
  INVALID_CREDENTIAL: "mainView.turnFailure.auth",
  ACCOUNT_SIGN_IN_REQUIRED: "mainView.turnFailure.auth",
  ACCOUNT_TOKEN_INVALID: "mainView.turnFailure.auth",
}

export function turnFailureKey(code: string): MessageKey {
  return FAILURE_KEYS[code] ?? "mainView.turnFailure.unknown"
}
