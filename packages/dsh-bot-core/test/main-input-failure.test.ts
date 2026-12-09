import { describe, expect, it } from "vitest"
import { sizeLabel } from "../src/client/main-input/size"
import { isRetryableFailure, type MainInputFailureCode } from "../src/shared/main-input"

describe("which upload failures can be tried again", () => {
  it("retries what a second go can fix", () => {
    const retryable: MainInputFailureCode[] = [
      "unknown-attachment",
      "incomplete-attachment",
      "environment-unavailable",
      "save-failed",
    ]
    for (const code of retryable) expect(isRetryableFailure(code), code).toBe(true)
  })

  it("does not retry a file the Host refuses by its rules", () => {
    const final: MainInputFailureCode[] = [
      "too-large",
      "too-many-attachments",
      "unreadable",
      "not-owner",
      "unknown-bot",
      "no-main-session",
      "closed",
      "empty",
      "rejected",
    ]
    for (const code of final) expect(isRetryableFailure(code), code).toBe(false)
  })
})

describe("attachment size label", () => {
  it("shows bytes, then kilo, mega and gigabytes", () => {
    expect(sizeLabel(0)).toBe("0 B")
    expect(sizeLabel(999)).toBe("999 B")
    expect(sizeLabel(1500)).toBe("1.5 KB")
    expect(sizeLabel(12_400)).toBe("12 KB")
    expect(sizeLabel(3_200_000)).toBe("3.2 MB")
    expect(sizeLabel(5_000_000_000)).toBe("5 GB")
  })
})
