import { describe, expect, it } from "vitest"
import { initialLine, lineAnchor, NO_LINE, updateLine } from "../src/client/reading/line"
import type { BotReadingView } from "../src/shared/reading"

const first = (id: string) => ({ id, sessionId: "m", seq: 1 })

const ready = (unread: number, id?: string): BotReadingView => ({
  state: "ready",
  revision: 0,
  manual: false,
  unread,
  ...(id === undefined ? {} : { first: first(id) }),
  canMarkUnread: false,
})

describe("the new messages line", () => {
  it("starts at the first unread item when the reading view has unread", () => {
    expect(initialLine(ready(2, "a"))).toEqual({ shown: true, anchor: first("a"), read: false })
    expect(initialLine(ready(0))).toBe(NO_LINE)
    expect(initialLine({ state: "loading" })).toBe(NO_LINE)
    expect(initialLine({ state: "failed" })).toBe(NO_LINE)
  })

  it("stays after it is read and keeps its anchor", () => {
    const shown = initialLine(ready(2, "a"))
    expect(updateLine(shown, ready(0), false, false)).toEqual({ ...shown, read: true })
    expect(updateLine({ ...shown, read: true }, ready(0), false, false)).toEqual({
      ...shown,
      read: true,
    })
  })

  it("moves to the first item of a later unread batch", () => {
    const read = { ...initialLine(ready(2, "a")), read: true }
    expect(updateLine(read, ready(1, "c"), false, false)).toEqual({
      shown: true,
      anchor: first("c"),
      read: false,
    })
  })

  it("does not move while the first batch is still unread", () => {
    const shown = initialLine(ready(2, "a"))
    expect(updateLine(shown, ready(1, "b"), false, false)).toBe(shown)
  })

  it("is removed when the owner sends a message", () => {
    const removed = updateLine(initialLine(ready(2, "a")), ready(2, "a"), true, false)
    expect(removed).toEqual({ shown: false, anchor: first("a"), read: true })
    expect(updateLine(removed, ready(2, "a"), false, false)).toBe(removed)
    expect(updateLine(removed, ready(1, "b"), false, false)).toEqual({
      shown: true,
      anchor: first("b"),
      read: false,
    })
  })

  it("does not start for a loading or failed reading view", () => {
    expect(updateLine(NO_LINE, { state: "loading" }, false, false)).toBe(NO_LINE)
    expect(updateLine(NO_LINE, { state: "failed" }, false, false)).toBe(NO_LINE)
  })

  it("does not start a new line while the reader watches the end", () => {
    const watching = updateLine(NO_LINE, ready(1, "a"), false, true)
    expect(watching).toBe(NO_LINE)
    expect(updateLine(watching, ready(0), false, true)).toBe(NO_LINE)
  })

  it("starts a line while the reader is away, unfocused or hidden", () => {
    expect(updateLine(NO_LINE, ready(1, "a"), false, false)).toEqual({
      shown: true,
      anchor: first("a"),
      read: false,
    })
  })

  it("keeps an existing line while the reader watches the end", () => {
    const shown = initialLine(ready(2, "a"))
    expect(updateLine(shown, ready(1, "b"), false, true)).toBe(shown)
    const read = { ...shown, read: true }
    expect(updateLine(read, ready(1, "c"), false, true)).toEqual({
      shown: true,
      anchor: first("c"),
      read: false,
    })
  })

  it("places the line before the oldest loaded item when the anchor is not loaded", () => {
    const line = initialLine(ready(2, "a"))
    expect(lineAnchor(line, ["a", "b"])).toEqual({ kind: "item", id: "a" })
    expect(lineAnchor(line, ["b", "c"])).toEqual({ kind: "start" })
    expect(lineAnchor(NO_LINE, ["a"])).toBeUndefined()
  })
})
