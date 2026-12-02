import { describe, expect, it } from "vitest"
import { offersFeedback } from "../src/shared/feedback"
import {
  BOT_SESSION_KINDS,
  CONVERSING_SESSION_KINDS,
  isConversingSession,
  isWorkingSession,
  WORKING_SESSION_KINDS,
} from "../src/shared/sessions"

describe("the kinds of a bot's sessions", () => {
  it("name every kind once", () => {
    expect(BOT_SESSION_KINDS).toEqual([
      "main",
      "web",
      "delegated",
      "schedule",
      "subagent",
      "curator",
    ])
  })

  it("call the Main, Web, Main-started and separate schedule sessions working sessions, not the helpers", () => {
    expect(WORKING_SESSION_KINDS).toEqual(["main", "web", "delegated", "schedule"])
    expect(BOT_SESSION_KINDS.filter(isWorkingSession)).toEqual(WORKING_SESSION_KINDS)
    expect(isWorkingSession("subagent")).toBe(false)
    expect(isWorkingSession("curator")).toBe(false)
  })

  it("call the Main and Web sessions the conversations with the owner", () => {
    expect(CONVERSING_SESSION_KINDS).toEqual(["main", "web"])
    expect(BOT_SESSION_KINDS.filter(isConversingSession)).toEqual(CONVERSING_SESSION_KINDS)
  })

  it("offer feedback in the working sessions only", () => {
    expect(BOT_SESSION_KINDS.filter((kind) => offersFeedback(true, kind))).toEqual(
      WORKING_SESSION_KINDS,
    )
    expect(BOT_SESSION_KINDS.filter((kind) => offersFeedback(false, kind))).toEqual([])
  })
})
