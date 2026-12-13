import { describe, expect, it } from "vitest"
import { driveFailure } from "../../../src/connector-google/host/drive/errors"
import { GoogleApiError } from "../../../src/connector-google/host/google"

describe("driveFailure", () => {
  it("names step 1 of the setup guide when an API is off", () => {
    const failure = driveFailure(
      new GoogleApiError(
        403,
        "Google Drive API has not been used in project 1",
        "accessNotConfigured",
      ),
    )
    expect(failure.message).toContain("Google Drive API and the Google Sheets API")
    expect(failure.message).toContain("step 1 of docs/google-connector-setup.md")
  })

  it("says a file is missing or not visible", () => {
    expect(driveFailure(new GoogleApiError(404, "File not found")).message).toBe(
      "Google Drive has no such file, or this account cannot see it.",
    )
  })

  it("says which permission is missing", () => {
    expect(
      driveFailure(new GoogleApiError(403, "Forbidden", "insufficientFilePermissions")).message,
    ).toBe("The account is not allowed to do this with this file.")
    expect(
      driveFailure(new GoogleApiError(403, "Forbidden", "insufficientPermissions")).message,
    ).toBe("The account is not allowed to do this with this file.")
  })

  it("says the account is out of space", () => {
    expect(
      driveFailure(new GoogleApiError(403, "Quota", "storageQuotaExceeded")).message,
    ).toContain("no space left")
  })

  it("asks to wait when Google is busy", () => {
    expect(driveFailure(new GoogleApiError(429, "Too many")).message).toContain("wait a moment")
    expect(
      driveFailure(new GoogleApiError(403, "Slow down", "rateLimitExceeded")).message,
    ).toContain("wait a moment")
  })

  it("asks to sign in again when the sign-in is gone", () => {
    expect(driveFailure(new GoogleApiError(401, "Unauthorized")).message).toContain(
      "sign in to the Google account again",
    )
  })

  it("keeps a message it has no words for", () => {
    const failure = driveFailure(new Error("Google answered 400: Bad name"))
    expect(failure.message).toBe("Google answered 400: Bad name")
  })
})
