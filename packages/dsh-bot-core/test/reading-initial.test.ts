import { describe, expect, it } from "vitest"
import { initialTarget, LINE_GAP_PX, lineShift } from "../src/client/reading/initial"

const base = {
  scrollerTop: 0,
  visibleBottom: 500,
  scrollTop: 0,
}

describe("the first scroll position", () => {
  it("goes to the end when there is no unread line", () => {
    expect(
      initialTarget({
        ...base,
        unread: false,
        lineTop: undefined,
        contentBottom: 1200,
      }),
    ).toEqual({ kind: "end" })
  })

  it("goes to the end when the unread part fits on screen", () => {
    expect(
      initialTarget({
        ...base,
        unread: true,
        lineTop: 800,
        contentBottom: 1200,
      }),
    ).toEqual({ kind: "end" })
  })

  it("puts the line just below the top when the unread part is longer than the screen", () => {
    expect(
      initialTarget({
        ...base,
        unread: true,
        lineTop: 600,
        contentBottom: 1500,
      }),
    ).toEqual({ kind: "line", scrollTop: 600 - LINE_GAP_PX })
  })

  it("keeps the current scroll and counts from it", () => {
    expect(
      initialTarget({
        ...base,
        scrollTop: 300,
        unread: true,
        lineTop: 100,
        contentBottom: 1200,
      }),
    ).toEqual({ kind: "line", scrollTop: 400 - LINE_GAP_PX })
  })

  it("never scrolls above the top", () => {
    expect(
      initialTarget({
        ...base,
        unread: true,
        lineTop: 10,
        contentBottom: 900,
        scrollTop: 0,
      }),
    ).toEqual({ kind: "line", scrollTop: 0 })
    expect(
      initialTarget({
        ...base,
        unread: false,
        lineTop: undefined,
        contentBottom: 300,
      }),
    ).toEqual({ kind: "end" })
  })
})

describe("keeping the line in place", () => {
  it("moves the scroll by how far the line moved", () => {
    expect(lineShift(50, 70)).toBe(20)
    expect(lineShift(50, 50)).toBe(0)
  })

  it("keeps the same place while content above grows more than once", () => {
    const place = 0
    let scrollTop = 1000
    let lineInContent = 1000
    for (const growth of [200, 0, 40]) {
      lineInContent += growth
      scrollTop += lineShift(place, lineInContent - scrollTop)
      expect(lineInContent - scrollTop).toBe(place)
    }
  })
})
