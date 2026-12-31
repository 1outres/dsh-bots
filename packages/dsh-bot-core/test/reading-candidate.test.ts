import { describe, expect, it } from "vitest"
import { seenCandidate } from "../src/client/reading/ack"
import type { BotReadingView } from "../src/shared/reading"

const loaded = [
  { id: "a", sessionId: "m", seq: 1 },
  { id: "b", sessionId: "m", seq: 2 },
  { id: "c", sessionId: "m", seq: 3 },
]

const ready = (unread: number, id?: string): BotReadingView => ({
  state: "ready",
  revision: 4,
  manual: false,
  unread,
  ...(id === undefined ? {} : { first: { id, sessionId: "m", seq: 2 } }),
  canMarkUnread: false,
})

describe("the position to acknowledge", () => {
  it("sends nothing when nothing is unread", () => {
    expect(seenCandidate(ready(0), loaded, "c")).toBeUndefined()
    expect(seenCandidate({ state: "loading" }, loaded, "c")).toBeUndefined()
    expect(seenCandidate({ state: "failed" }, loaded, "c")).toBeUndefined()
  })

  it("sends nothing while the last seen item is before the first unread item", () => {
    expect(seenCandidate(ready(2, "b"), loaded, "a")).toBeUndefined()
    expect(seenCandidate(ready(2, "b"), loaded, "b")).toEqual({
      through: { sessionId: "m", seq: 2 },
      revision: 4,
    })
    expect(seenCandidate(ready(2, "b"), loaded, "c")).toEqual({
      through: { sessionId: "m", seq: 3 },
      revision: 4,
    })
  })

  it("sends the last seen item when the first unread item is not loaded", () => {
    expect(seenCandidate(ready(2, "older"), loaded, "a")).toEqual({
      through: { sessionId: "m", seq: 1 },
      revision: 4,
    })
  })

  it("sends nothing without a seen item", () => {
    expect(seenCandidate(ready(2, "b"), loaded, undefined)).toBeUndefined()
    expect(seenCandidate(ready(2, "b"), loaded, "gone")).toBeUndefined()
  })
})
