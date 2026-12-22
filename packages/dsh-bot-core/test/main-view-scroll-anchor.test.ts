import { describe, expect, it } from "vitest"
import { hasMoreRight } from "../src/client/files/table-overflow"
import { anchorShift, pickAnchor } from "../src/client/main-view/scroll-anchor"

describe("scroll anchors", () => {
  it("picks the first item that is still visible at the top of the viewport", () => {
    const boxes = [
      { id: "above", top: -80, bottom: -10 },
      { id: "visible", top: 20, bottom: 90 },
      { id: "below", top: 200, bottom: 260 },
    ]
    expect(pickAnchor(boxes, 0)).toEqual({ id: "visible", offset: 20 })
  })

  it("returns no anchor when no item is visible", () => {
    expect(pickAnchor([{ id: "above", top: -80, bottom: 0 }], 0)).toBeUndefined()
    expect(pickAnchor([], 0)).toBeUndefined()
  })

  it("tells how much the scroll position must move to keep the anchor in place", () => {
    expect(anchorShift({ id: "a", offset: 20 }, { id: "a", top: 55, bottom: 120 }, 0)).toBe(35)
  })
})

describe("horizontal table overflow", () => {
  it("reports more content to the right only while some remains", () => {
    expect(hasMoreRight(0, 300, 400)).toBe(true)
    expect(hasMoreRight(99, 300, 400)).toBe(false)
    expect(hasMoreRight(100, 300, 400)).toBe(false)
    expect(hasMoreRight(0, 300, 300)).toBe(false)
  })
})
