import { RemoteCallError } from "./remote-feed"

export type FailureKind = "connection" | "refused" | "internal"

const CONNECTION_TEXT =
  /(failed to fetch|fetch failed|load failed|networkerror|network error|offline|the network connection was lost|the internet connection appears to be offline|err_[a-z_]+)/i

const REFUSAL_CODE =
  /(not-owner|refused|invalid|not-found|forbidden|denied|permission|conflict|bad-request)/i

export function failureKindOfCode(code: string | undefined): FailureKind {
  if (code === undefined) return "internal"
  return REFUSAL_CODE.test(code) ? "refused" : "internal"
}

export function failureKindOf(error: unknown): FailureKind {
  if (error instanceof RemoteCallError) return failureKindOfCode(error.code)
  const message = error instanceof Error ? error.message : String(error)
  return CONNECTION_TEXT.test(message) ? "connection" : "internal"
}
