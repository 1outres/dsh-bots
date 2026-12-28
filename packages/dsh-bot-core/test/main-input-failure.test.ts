import { describe, expect, it } from "vitest"
import { formatBytes } from "../src/shared/bytes"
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
      "vm-updating",
      "preset-unavailable",
    ]
    for (const code of final) expect(isRetryableFailure(code), code).toBe(false)
  })
})

describe("attachment size label", () => {
  it("counts in steps of 1024, like the limits the Host sets", () => {
    expect(formatBytes(0)).toBe("0 B")
    expect(formatBytes(1023)).toBe("1023 B")
    expect(formatBytes(1536)).toBe("1.5 KiB")
    expect(formatBytes(12_400)).toBe("12 KiB")
    expect(formatBytes(25 * 1024 * 1024)).toBe("25 MiB")
    expect(formatBytes(30_000_000)).toBe("29 MiB")
    expect(formatBytes(5 * 1024 ** 3)).toBe("5.0 GiB")
  })
})
