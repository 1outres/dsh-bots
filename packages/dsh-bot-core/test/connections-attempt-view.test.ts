import { describe, expect, it } from "vitest"
import { attemptLook } from "../src/client/accounts/AccountsGroup"
import { CONNECTIONS_EN, CONNECTIONS_JA } from "../src/client/i18n-connections"
import { t } from "./support/client"

describe("the state of a sign-in attempt", () => {
  const english = (value: { en: string }) => value.en
  const japanese = (value: { en: string; ja?: string }) => value.ja ?? value.en

  it("shows a cancelled sign-in as its own quiet state, not as a failure", () => {
    expect(attemptLook(t, english, { kind: "cancelled", at: 3 })).toEqual({
      label: "connections.attempt.cancelled",
      tone: "idle",
      state: "connections.attempt.state.cancelled",
    })
  })

  it("fills the reason of a failed sign-in into its text, in the language of the screen", () => {
    const failed = {
      kind: "failed" as const,
      reason: { en: "the sign-in expired", ja: "サインインの期限が切れました" },
      at: 3,
    }
    expect(attemptLook(t, japanese, failed)).toEqual({
      label: "connections.attempt.failed(サインインの期限が切れました)",
      tone: "danger",
      state: "connections.attempt.state.failed",
    })
    expect(attemptLook(t, english, failed, { en: "The sign-in did not finish." }).label).toBe(
      "connections.attempt.failed(The sign-in did not finish.)",
    )
  })

  it("has plain words for a cancelled sign-in in English and Japanese", () => {
    expect(CONNECTIONS_EN["connections.attempt.cancelled"]).toBe("Sign-in cancelled")
    expect(CONNECTIONS_JA["connections.attempt.cancelled"]).toBe("サインインを取り消しました")
    expect(CONNECTIONS_EN["connections.attempt.state.cancelled"]).toBe("Cancelled")
    expect(CONNECTIONS_JA["connections.attempt.state.cancelled"]).toBe("取り消し")
  })
})
