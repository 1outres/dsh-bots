export type RedmineFailure =
  | { readonly kind: "rejected"; readonly status: number }
  | { readonly kind: "forbidden"; readonly status: number }
  | { readonly kind: "not-found"; readonly status: number }
  | { readonly kind: "conflict"; readonly status: number }
  | { readonly kind: "invalid"; readonly status: number; readonly messages: readonly string[] }
  | {
      readonly kind: "limited"
      readonly status: number
      readonly retryAfterSeconds: number | undefined
    }
  | { readonly kind: "redirected"; readonly status: number; readonly location: string | undefined }
  | { readonly kind: "unreadable"; readonly status: number }
  | { readonly kind: "too-large"; readonly limit: number }
  | { readonly kind: "failed"; readonly status: number; readonly messages: readonly string[] }
  | { readonly kind: "unexpected"; readonly path: string; readonly problem: string }

const later = (seconds: number | undefined) =>
  seconds === undefined ? "Try again later." : `Try again in ${seconds} seconds.`

const sentences = (messages: readonly string[]) => messages.join("; ")

export function describeFailure(failure: RedmineFailure): string {
  switch (failure.kind) {
    case "rejected":
      return `Redmine did not accept the key (HTTP ${failure.status}). The user must enter the key again in the bot's Connectors settings.`
    case "forbidden":
      return "Redmine: this account cannot see this, or its role does not allow this (or the module is off in the project)."
    case "not-found":
      return "Redmine: not found, or this account cannot see it."
    case "conflict":
      return "Redmine: someone else changed this page. Read it again, then change it."
    case "invalid":
      return `Redmine: ${sentences(failure.messages)}`
    case "limited":
      return failure.status === 429
        ? `Redmine: too many requests. ${later(failure.retryAfterSeconds)}`
        : `Redmine: the server is busy. ${later(failure.retryAfterSeconds)}`
    case "redirected":
      return `Redmine answered with a redirect (HTTP ${failure.status}) to ${failure.location ?? "no address"}. Check the server URL of this account.`
    case "unreadable":
      return `Redmine answered HTTP ${failure.status} without JSON it could read.`
    case "too-large":
      return `Redmine's answer was larger than ${failure.limit / 1024 / 1024} MiB; ask for less (a smaller limit).`
    case "failed":
      return failure.messages.length === 0
        ? `Redmine answered HTTP ${failure.status}.`
        : `Redmine: ${sentences(failure.messages)}`
    case "unexpected":
      return `Redmine's answer to ${failure.path} did not have the expected shape: ${failure.problem}.`
  }
}

export class RedmineError extends Error {
  override readonly name = "RedmineError"
  constructor(readonly failure: RedmineFailure) {
    super(describeFailure(failure))
  }
}
