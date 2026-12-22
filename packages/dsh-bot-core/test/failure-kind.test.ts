import { describe, expect, it } from "vitest"
import { failureKindOf, failureKindOfCode } from "../src/client/failure-kind"
import { en, ja } from "../src/client/i18n"
import { failureKindText } from "../src/client/main-input/failure-text"
import { RemoteCallError } from "../src/client/remote-feed"
import { translateWith } from "./support/client"

describe("telling connection problems, refusals and internal failures apart", () => {
  it("reads a failed fetch as a connection problem", () => {
    expect(failureKindOf(new Error("Failed to fetch"))).toBe("connection")
    expect(failureKindOf(new Error("client api: botMainInput/send failed: Failed to fetch"))).toBe(
      "connection",
    )
    expect(failureKindOf(new Error("Load failed"))).toBe("connection")
    expect(failureKindOf(new Error("offline"))).toBe("connection")
  })

  it("reads a refusal code as a refusal", () => {
    expect(failureKindOf(new RemoteCallError("bot-main-input/not-owner", "Only the owner"))).toBe(
      "refused",
    )
    expect(failureKindOf(new RemoteCallError("gateway/bad-request", "bad"))).toBe("refused")
    expect(failureKindOfCode("gateway/arguments-invalid")).toBe("refused")
  })

  it("keeps an unknown error as an internal failure", () => {
    expect(failureKindOf(new Error("TypeError: x is not a function"))).toBe("internal")
    expect(failureKindOfCode(undefined)).toBe("internal")
    expect(failureKindOfCode("session/agent-busy")).toBe("internal")
  })

  it("writes each kind in the user's language", () => {
    expect(failureKindText(translateWith(en), "connection")).toBe(
      "The connection failed. Try again.",
    )
    expect(failureKindText(translateWith(en), "refused")).toBe(
      "The bot refused the message. Check what you sent.",
    )
    expect(failureKindText(translateWith(en), "internal")).toBe(
      "Something went wrong inside the bot. Try again.",
    )
    expect(failureKindText(translateWith(ja), "connection")).toBe(
      "通信に失敗しました。もう一度試してください。",
    )
    expect(failureKindText(translateWith(ja), "refused")).toBe(
      "ボットがメッセージを受け付けませんでした。内容を確かめてください。",
    )
    expect(failureKindText(translateWith(ja), "internal")).toBe(
      "内部の失敗が起きました。もう一度試してください。",
    )
  })
})
