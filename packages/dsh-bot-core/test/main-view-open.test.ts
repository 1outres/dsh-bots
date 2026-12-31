import { describe, expect, it } from "vitest"
import { showsSkeleton, timelineOpened } from "../src/client/main-view/open"
import type { TimelineState } from "../src/client/main-view/state"
import type { BotReadingView } from "../src/shared/reading"

const timeline: TimelineState = {
  status: "ready",
  mainSessionId: "m",
  items: [],
  earlier: { kind: "none" },
  pending: [],
  reconnecting: false,
  reconnects: 0,
}

const loading: BotReadingView = { state: "loading" }
const ready: BotReadingView = {
  state: "ready",
  revision: 0,
  manual: false,
  unread: 0,
  canMarkUnread: false,
}

describe("the timeline stays open once it has opened", () => {
  it("marks the timeline opened only after the timeline and the reading view settle", () => {
    expect(timelineOpened(false, { status: "loading" }, ready)).toBe(false)
    expect(timelineOpened(false, timeline, loading)).toBe(false)
    expect(timelineOpened(false, timeline, ready)).toBe(true)
    expect(timelineOpened(false, timeline, { state: "failed" })).toBe(true)
    expect(timelineOpened(true, timeline, loading)).toBe(true)
  })

  it("shows the skeleton only before the timeline has opened", () => {
    expect(showsSkeleton({ status: "loading" }, ready, false)).toBe(true)
    expect(showsSkeleton(timeline, loading, false)).toBe(true)
    expect(showsSkeleton(timeline, loading, true)).toBe(false)
    expect(showsSkeleton(timeline, ready, false)).toBe(false)
    expect(showsSkeleton({ status: "failed", message: "no" }, loading, false)).toBe(false)
  })
})
