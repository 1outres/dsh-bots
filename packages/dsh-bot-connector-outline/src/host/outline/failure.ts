export type OutlineFailure =
  | {
      readonly kind: "rejected"
      readonly status: number
      readonly error: string
      readonly message: string
    }
  | {
      readonly kind: "denied"
      readonly status: number
      readonly error: string
      readonly message: string
    }
  | { readonly kind: "conflict" }
  | {
      readonly kind: "limited"
      readonly error: string
      readonly message: string
      readonly retryAfterSeconds: number | undefined
    }
  | {
      readonly kind: "failed"
      readonly status: number
      readonly error: string
      readonly message: string
      readonly retryAfterSeconds: number | undefined
    }
  | { readonly kind: "redirected"; readonly status: number; readonly location: string | undefined }
  | { readonly kind: "unreadable"; readonly status: number }
  | { readonly kind: "too-large"; readonly limit: number }
  | { readonly kind: "unexpected"; readonly method: string; readonly problem: string }

const SCOPE_HINT =
  "The key may lack a scope this needs (read and write), or the user may not be allowed to do this."

const later = (seconds: number | undefined) =>
  seconds === undefined ? "Try again later." : `Try again in ${seconds} seconds.`

export function describeFailure(failure: OutlineFailure): string {
  switch (failure.kind) {
    case "rejected":
      return `Outline did not accept the key (HTTP ${failure.status}: ${failure.message}). The user must enter the key again in the bot's Connectors settings.`
    case "denied":
      return failure.error === "authorization_error"
        ? `Outline: ${failure.message} (${failure.error}). ${SCOPE_HINT}`
        : `Outline: ${failure.message} (${failure.error})`
    case "conflict":
      return "Someone else changed this document. Read it again, then change it."
    case "limited":
      return `Outline: ${failure.message} (${failure.error}). ${later(failure.retryAfterSeconds)}`
    case "failed":
      return failure.retryAfterSeconds === undefined
        ? `Outline: ${failure.message} (${failure.error})`
        : `Outline: ${failure.message} (${failure.error}). ${later(failure.retryAfterSeconds)}`
    case "redirected":
      return `Outline answered with a redirect (HTTP ${failure.status}) to ${failure.location ?? "no address"}; the server URL of this account may be wrong.`
    case "unreadable":
      return `Outline answered HTTP ${failure.status} without an error it could read.`
    case "too-large":
      return `Outline's answer was larger than ${failure.limit / 1024 / 1024} MiB; ask for less (a smaller limit).`
    case "unexpected":
      return `Outline's answer to ${failure.method} did not have the expected shape: ${failure.problem}`
  }
}

export class OutlineError extends Error {
  override readonly name = "OutlineError"
  constructor(readonly failure: OutlineFailure) {
    super(describeFailure(failure))
  }
}
