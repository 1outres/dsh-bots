import { describe, expect, it } from "vitest"
import { lastSeen, visibleBottom } from "../src/client/reading/seen"

describe("the visible bottom of the timeline", () => {
  const scroller = { top: 0, bottom: 500 }

  it("is the top of the composer seat while it covers the scroller", () => {
    expect(visibleBottom(scroller, { top: 400, bottom: 600 })).toBe(400)
    expect(visibleBottom(scroller, { top: 450, bottom: 500 })).toBe(450)
  })

  it("is the bottom of the scroller when the seat does not overlap or is absent", () => {
    expect(visibleBottom(scroller, { top: 600, bottom: 700 })).toBe(500)
    expect(visibleBottom(scroller, { top: -200, bottom: -10 })).toBe(500)
    expect(visibleBottom(scroller, undefined)).toBe(500)
  })
})

describe("the last seen item", () => {
  const boxes = [
    { id: "a", top: -100, bottom: -40 },
    { id: "b", top: 0, bottom: 60 },
    { id: "c", top: 60, bottom: 180 },
    { id: "d", top: 180, bottom: 320 },
  ]

  it("is the last item whose bottom edge is inside the visible bottom", () => {
    expect(lastSeen(boxes, 500)).toBe("d")
    expect(lastSeen(boxes, 200)).toBe("c")
    expect(lastSeen(boxes, 180)).toBe("c")
    expect(lastSeen(boxes, 179)).toBe("b")
    expect(lastSeen(boxes, 59)).toBe("a")
    expect(lastSeen(boxes, 0)).toBe("a")
    expect(lastSeen(boxes, -100)).toBeUndefined()
  })
})
