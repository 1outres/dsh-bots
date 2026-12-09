import type {
  ConnectionMethod,
  ConnectionProviderReadiness,
  ConnectionStatus,
} from "../../shared/connections"
import type { ConnectorText } from "../../shared/connectors"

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

function enterAgain(account: string, method: ConnectionMethod): string {
  switch (method) {
    case "oauth":
    case "managed":
      return `${account} must be signed in again by the user in the bot's Connectors settings`
    case "credential":
      return `the key of ${account} must be entered again by the user in the bot's Connectors settings`
    case "secret":
      return `the values of ${account} must be entered again by the user in the bot's Connectors settings`
  }
}

export function statusProblem(
  account: string,
  method: ConnectionMethod,
  status: Exclude<ConnectionStatus, "active">,
  reason: ConnectorText | undefined,
): string {
  const why = reason === undefined ? "" : `: ${reason.en}`
  switch (status) {
    case "needs-reauth":
      return `${enterAgain(account, method)}${why}`
    case "revoked":
      return `the access of ${account} was revoked; the user must sign it in again in the bot's Connectors settings${why}`
    case "error":
      return `${account} cannot be used now${why}`
  }
}

export function keyNotCheckedText(providerName: string): ConnectorText {
  return {
    en: `${providerName} could not check the key.`,
    ja: `${providerName} はキーを確かめられませんでした。`,
  }
}

export function otherAccountKeyText(entered: string, connected: string): ConnectorText {
  return {
    en: `This key is for ${entered}, but this connection is ${connected}.`,
    ja: `このキーは ${entered} のものです。この接続は ${connected} です。`,
  }
}

export function clientReplacedText(providerName: string): ConnectorText {
  return {
    en: `The OAuth client of ${providerName} was registered again. Sign in to this account again.`,
    ja: `${providerName} の OAuth クライアントを登録し直しました。このアカウントはもう一度サインインしてください。`,
  }
}

export function keyRefusedText(providerName: string, status: number): ConnectorText {
  return {
    en: `${providerName} did not accept the key (HTTP ${status})`,
    ja: `${providerName} がキーを受け付けませんでした（HTTP ${status}）`,
  }
}
