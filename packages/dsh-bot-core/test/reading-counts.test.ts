import { describe, expect, it } from "vitest"
import {
  badgeText,
  shownCount,
  shownCounts,
  totalShown,
  totalUnread,
} from "../src/client/reading/counts"
import type { BotReadingView } from "../src/shared/reading"

const ready = (unread: number): BotReadingView => ({
  state: "ready",
  revision: 0,
  manual: false,
  unread,
  canMarkUnread: false,
})

describe("unread counts", () => {
  it("shows 99+ from 100 up", () => {
    expect(badgeText(0)).toBe("0")
    expect(badgeText(3)).toBe("3")
    expect(badgeText(99)).toBe("99")
    expect(badgeText(100)).toBe("99+")
    expect(badgeText(1200)).toBe("99+")
  })

  it("hides the count of the bot being read at the end", () => {
    expect(shownCount(ready(4), false)).toBe(4)
    expect(shownCount(ready(4), true)).toBe(0)
    expect(shownCount({ state: "loading" }, false)).toBe(0)
    expect(shownCount({ state: "failed" }, false)).toBe(0)
  })

  it("lists only the bots with a shown count", () => {
    const views = {
      a: ready(2),
      b: ready(5),
      c: ready(0),
      d: { state: "loading" as const },
      e: { state: "failed" as const },
    }
    expect(shownCounts(views, new Set(["b"]))).toEqual({ a: 2 })
  })

  it("adds the unread counts of every ready bot", () => {
    expect(
      totalUnread({
        a: ready(2),
        b: ready(5),
        c: { state: "loading" },
        d: { state: "failed" },
      }),
    ).toBe(7)
    expect(totalUnread({})).toBe(0)
  })

  it("adds the counts shown on the badges", () => {
    expect(totalShown({ a: 2, b: 5 })).toBe(7)
    expect(totalShown({})).toBe(0)
  })
})
