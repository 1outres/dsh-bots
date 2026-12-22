import { describe, expect, it } from "vitest"
import type { createTimelinesHub } from "../src/client/main-view/model"
import { createSeenRequestIds, seenRequestIdsOf } from "../src/client/main-view/seen-requests"
import type { TimelineState } from "../src/client/main-view/state"
import { createStore } from "../src/client/observable"
import type { MainPendingMessage, MainTimelineItem } from "../src/shared/main-view"

const AT = Date.UTC(2026, 11, 10)
const base = { sessionId: "m", seq: 1, at: AT }
const person = (id: string, requestId?: string): MainTimelineItem => ({
  ...base,
  kind: "person",
  id,
  author: { kind: "web" },
  text: id,
  images: [],
  files: [],
  ...(requestId === undefined ? {} : { requestId }),
})
const pending = (id: string, requestId?: string): MainPendingMessage => ({
  id,
  sessionId: "m",
  at: AT,
  mode: "steer",
  author: { kind: "web" },
  text: id,
  images: [],
  files: [],
  ...(requestId === undefined ? {} : { requestId }),
})
const ready = (items: readonly MainTimelineItem[], waiting: readonly MainPendingMessage[] = []) =>
  ({
    status: "ready",
    mainSessionId: "m",
    items,
    earlier: { kind: "none" },
    pending: waiting,
    reconnecting: false,
    reconnects: 0,
  }) satisfies TimelineState

describe("the request ids the timeline has shown", () => {
  it("collects the ids of person messages and pending messages", () => {
    expect([
      ...seenRequestIdsOf(ready([person("p1", "r1"), person("p2")], [pending("q1", "r2")])),
    ]).toEqual(["r1", "r2"])
    expect(seenRequestIdsOf({ status: "loading" }).size).toBe(0)
    expect(seenRequestIdsOf(ready([person("p1")])).size).toBe(0)
  })

  it("passes a new set on when the timeline shows another request id", () => {
    const state = createStore<TimelineState>(ready([person("p1", "r1")]))
    const timelines = {
      feed: () => state,
    } as unknown as ReturnType<typeof createTimelinesHub>
    const seen = createSeenRequestIds(timelines)("a")
    const changed: string[][] = []
    const off = seen.subscribe(() => changed.push([...seen.getSnapshot()]))
    state.set(ready([person("p1", "r1"), person("p2", "r2")]))
    off()
    expect([...seen.getSnapshot()]).toEqual(["r1", "r2"])
    expect(changed).toEqual([["r1", "r2"]])
  })
})
