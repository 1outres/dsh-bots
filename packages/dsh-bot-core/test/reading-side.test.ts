import { describe, expect, it } from "vitest"
import type { SessionStatus } from "../src/client/dsh/session"
import { childUnread, sideUnread } from "../src/client/reading/side"

const status = (completionUnread: boolean): SessionStatus => ({
  completionUnread,
  completionFailed: false,
})

describe("the unread mark of side sessions", () => {
  const map = new Map<string, SessionStatus>([
    ["a", status(true)],
    ["b", status(false)],
  ])

  it("follows the session status completionUnread flag", () => {
    expect(sideUnread(map, "a")).toBe(true)
    expect(sideUnread(map, "b")).toBe(false)
    expect(sideUnread(map, "missing")).toBe(false)
  })

  it("finds an unread side session but skips archived and managed ones", () => {
    const sessions = [
      { id: "a", archived: false },
      { id: "b", archived: false },
    ]
    expect(childUnread(map, sessions, new Set())).toBe(true)
    expect(childUnread(map, sessions, new Set(["a"]))).toBe(false)
    expect(childUnread(map, [{ id: "a", archived: true }], new Set())).toBe(false)
  })
})
