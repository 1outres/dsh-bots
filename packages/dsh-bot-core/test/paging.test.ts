import { describe, expect, it } from "vitest"
import {
  firstPage,
  OVERVIEW_CHARS,
  PAGE_CHARS,
  pageAt,
  windowAround,
} from "../src/host/paging/pages"
import { pageRange, pageText, pastEnd, type ReadOn } from "../src/host/paging/texts"

const READ_ON: ReadOn = {
  tool: "session_read",
  args: { session_id: "s2", message_id: "a1" },
}

describe("text pages", () => {
  it("are 2,000 characters for an overview and 8,000 for a page read on", () => {
    expect(OVERVIEW_CHARS).toBe(2000)
    expect(PAGE_CHARS).toBe(8000)
  })

  it("keep a short text whole, counting code points", () => {
    expect(firstPage("héllo 😀", 10)).toEqual({
      text: "héllo 😀",
      offset: 0,
      end: 7,
      total: 7,
      next: undefined,
    })
  })

  it("cut a long text at the size and say where to read on, never splitting a surrogate pair", () => {
    expect(firstPage("😀".repeat(5), 3)).toEqual({
      text: "😀😀😀",
      offset: 0,
      end: 3,
      total: 5,
      next: 3,
    })
  })

  it("read on from an offset, up to the end", () => {
    const text = "abcdefghij"
    expect(pageAt(text, 2, 4)).toEqual({
      kind: "page",
      page: { text: "cdef", offset: 2, end: 6, total: 10, next: 6 },
    })
    expect(pageAt(text, 6, 4)).toEqual({
      kind: "page",
      page: { text: "ghij", offset: 6, end: 10, total: 10, next: undefined },
    })
    expect(pageAt("a😀b😀c", 3, 2)).toEqual({
      kind: "page",
      page: { text: "😀c", offset: 3, end: 5, total: 5, next: undefined },
    })
  })

  it("refuse an offset at or past the end, but read an empty text from 0", () => {
    expect(pageAt("abc", 3, 4)).toEqual({ kind: "past-end", offset: 3, total: 3 })
    expect(pageAt("abc", 9, 4)).toEqual({ kind: "past-end", offset: 9, total: 3 })
    expect(pageAt("", 0, 4)).toEqual({
      kind: "page",
      page: { text: "", offset: 0, end: 0, total: 0, next: undefined },
    })
    expect(pageAt("", 1, 4)).toEqual({ kind: "past-end", offset: 1, total: 0 })
  })

  it("make a full window around a place, moved back from the end", () => {
    expect(windowAround("abcdefghij", 8, 4)).toEqual({
      text: "ghij",
      offset: 6,
      end: 10,
      total: 10,
      next: undefined,
    })
    expect(windowAround("abcdefghij", -3, 4)).toEqual({
      text: "abcd",
      offset: 0,
      end: 4,
      total: 10,
      next: 4,
    })
    expect(windowAround("abc", 1, 4)).toEqual({
      text: "abc",
      offset: 0,
      end: 3,
      total: 3,
      next: undefined,
    })
  })
})

describe("text page texts", () => {
  it("add nothing to a text shown whole", () => {
    expect(pageText(firstPage("abc", 10), READ_ON)).toBe("abc")
  })

  it("end a cut text with how much is left and the call that reads on", () => {
    expect(pageText(firstPage("abcde", 4), READ_ON)).toBe(
      'abcd… [cut: 1 more character; read on with session_read session_id="s2" message_id="a1" offset=4]',
    )
    expect(
      pageText(firstPage("abcdefg", 4), {
        tool: "conversation_read",
        args: { session: "main", message: 12 },
      }),
    ).toBe(
      'abcd… [cut: 3 more characters; read on with conversation_read session="main" message=12 offset=4]',
    )
  })

  it("say which characters a page holds", () => {
    expect(pageRange({ text: "x", offset: 2000, end: 10000, total: 15321, next: 10000 })).toBe(
      "characters 2000–9999 of 15321",
    )
    expect(pageRange(firstPage("", 4))).toBe("no characters (it is empty)")
  })

  it("say why an offset cannot be read", () => {
    expect(pastEnd(3, 3)).toBe("offset 3 is past the end: the text has 3 characters")
    expect(pastEnd(1, 1)).toBe("offset 1 is past the end: the text has 1 character")
  })
})
