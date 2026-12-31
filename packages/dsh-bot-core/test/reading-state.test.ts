import { describe, expect, it } from "vitest"
import { type ReadingState, readingView, viewsOf } from "../src/client/reading/state"

const ready: ReadingState = {
  status: "ready",
  snapshot: {
    bots: {
      a: { state: "ready", revision: 1, manual: false, unread: 2, canMarkUnread: false },
      b: { state: "failed" },
    },
  },
}

describe("the reading state", () => {
  it("gives every bot a view, keeping unknown bots loading", () => {
    expect(readingView({ status: "loading" }, "a")).toEqual({ state: "loading" })
    expect(readingView({ status: "failed" }, "a")).toEqual({ state: "failed" })
    expect(readingView(ready, "a")).toMatchObject({ state: "ready", unread: 2 })
    expect(readingView(ready, "b")).toEqual({ state: "failed" })
    expect(readingView(ready, "missing")).toEqual({ state: "loading" })
  })

  it("lists the views only while ready", () => {
    expect(viewsOf(ready)).toEqual(ready.status === "ready" ? ready.snapshot.bots : {})
    expect(viewsOf({ status: "loading" })).toEqual({})
    expect(viewsOf({ status: "failed" })).toEqual({})
  })
})
