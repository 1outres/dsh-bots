import { describe, expect, it } from "vitest"
import { createPresenceStore, hiddenBots } from "../src/client/reading/presence"

describe("hiding the count of the bot being read", () => {
  const views = {
    a: { state: "ready" as const, revision: 0, manual: false, unread: 1, canMarkUnread: false },
    c: { state: "ready" as const, revision: 0, manual: true, unread: 1, canMarkUnread: false },
  }

  it("hides only the following bots while the tab is visible and focused", () => {
    const following = { a: true, b: false, c: true }
    expect(hiddenBots(following, { visible: true, focused: true }, views)).toEqual(new Set(["a"]))
    expect(hiddenBots(following, { visible: true, focused: false }, views)).toEqual(new Set())
    expect(hiddenBots(following, { visible: false, focused: true }, views)).toEqual(new Set())
  })

  it("never hides a bot whose reading view is manual", () => {
    expect(hiddenBots({ c: true }, { visible: true, focused: true }, views)).toEqual(new Set())
    expect(
      hiddenBots(
        { c: true },
        { visible: true, focused: true },
        { c: { state: "ready", revision: 1, manual: false, unread: 1, canMarkUnread: false } },
      ),
    ).toEqual(new Set(["c"]))
  })

  it("records which bots follow the end", () => {
    const presence = createPresenceStore()
    presence.report("a", true)
    expect(presence.following.getSnapshot()).toEqual({ a: true })
    presence.report("a", true)
    expect(presence.following.getSnapshot()).toEqual({ a: true })
    presence.report("b", true)
    presence.report("a", false)
    expect(presence.following.getSnapshot()).toEqual({ b: true })
  })
})
