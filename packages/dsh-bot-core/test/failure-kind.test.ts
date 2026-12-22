import { describe, expect, it } from "vitest"
import {
  DSH_GATEWAY_FAILURE_CODES,
  failureKindOf,
  isGatewayFailureCode,
} from "../src/client/failure-kind"
import { en, ja } from "../src/client/i18n"
import { failureKindText } from "../src/client/main-input/failure-text"
import { RemoteCallError } from "../src/client/remote-feed"
import { translateWith } from "./support/client"

describe("telling a known connection problem from an unknown result", () => {
  it("treats the gateway's carrier failure as an unknown result", () => {
    expect(
      failureKindOf(
        new RemoteCallError(
          "gateway/internal",
          "client api: botMainInput/send failed: Failed to fetch",
        ),
      ),
    ).toBe("unknown")
  })

  it("does not read the message of a thrown error to guess the kind", () => {
    expect(failureKindOf(new Error("Failed to fetch"))).toBe("unknown")
    expect(failureKindOf(new Error("offline"))).toBe("unknown")
    expect(failureKindOf(new Error("TypeError: x is not a function"))).toBe("unknown")
  })

  it("calls a failure a connection problem only when the connection is known to be lost", () => {
    expect(failureKindOf(new Error("Failed to fetch"), true)).toBe("connection")
    expect(failureKindOf(new RemoteCallError("gateway/internal", "carrier failed"), true)).toBe(
      "connection",
    )
  })

  it("knows the gateway codes from DSH", () => {
    expect(DSH_GATEWAY_FAILURE_CODES).toContain("gateway/internal")
    expect(DSH_GATEWAY_FAILURE_CODES).toContain("gateway/cancelled")
    expect(DSH_GATEWAY_FAILURE_CODES).toContain("gateway/carrier-lost")
    expect(isGatewayFailureCode("gateway/bad-request")).toBe(true)
    expect(isGatewayFailureCode("bot-main-input/not-owner")).toBe(false)
  })

  it("treats any RemoteCallError as an unknown result, even a Host business one", () => {
    expect(failureKindOf(new RemoteCallError("bot-main-input/not-owner", "Only the owner"))).toBe(
      "unknown",
    )
  })

  it("writes each kind in the user's language", () => {
    expect(failureKindText(translateWith(en), "connection")).toBe(
      "The connection failed. Try again.",
    )
    expect(failureKindText(translateWith(en), "unknown")).toBe(
      "Could not confirm whether it was done. Try again.",
    )
    expect(failureKindText(translateWith(ja), "connection")).toBe(
      "通信に失敗しました。もう一度試してください。",
    )
    expect(failureKindText(translateWith(ja), "unknown")).toBe(
      "完了したか確認できませんでした。もう一度試してください。",
    )
  })
})
