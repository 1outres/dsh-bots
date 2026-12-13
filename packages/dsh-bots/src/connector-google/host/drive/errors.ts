import { googleReason, googleStatus } from "../google"

const ENABLE_APIS =
  "Turn the Google Drive API and the Google Sheets API on for the project as step 1 of docs/google-connector-setup.md says."

export function driveFailure(error: unknown): Error {
  if (!(error instanceof Error)) return new Error(String(error))
  const status = googleStatus(error)
  const reason = googleReason(error)
  if (status === undefined && reason === undefined) return error
  if (reason === "accessNotConfigured") {
    return new Error(`Google has not turned on an API this needs for the project. ${ENABLE_APIS}`)
  }
  if (reason === "insufficientPermissions" || reason === "insufficientFilePermissions") {
    return new Error("The account is not allowed to do this with this file.")
  }
  if (reason === "storageQuotaExceeded") {
    return new Error("The Google account has no space left in its Drive.")
  }
  if (reason === "rateLimitExceeded" || reason === "userRateLimitExceeded" || status === 429) {
    return new Error("Google Drive is busy right now; wait a moment and try again.")
  }
  switch (status) {
    case 401:
      return new Error("Google no longer accepts the sign-in; sign in to the Google account again.")
    case 403:
      return new Error("Google Drive refused this. The account may not do this with this file.")
    case 404:
      return new Error("Google Drive has no such file, or this account cannot see it.")
    default:
      return error
  }
}
