import { describe, expect, it } from "vitest"
import { linkSegments } from "../src/client/main-view/linkify"

describe("linkSegments", () => {
  it("returns plain text as one text segment", () => {
    expect(linkSegments("hello\nworld")).toEqual([{ kind: "text", text: "hello\nworld" }])
    expect(linkSegments("")).toEqual([])
  })

  it("makes http and https URLs into links and keeps the text around them", () => {
    expect(linkSegments("see https://example.com/a?b=1#c and http://example.org now")).toEqual([
      { kind: "text", text: "see " },
      { kind: "link", href: "https://example.com/a?b=1#c", text: "https://example.com/a?b=1#c" },
      { kind: "text", text: " and " },
      { kind: "link", href: "http://example.org", text: "http://example.org" },
      { kind: "text", text: " now" },
    ])
  })

  it("leaves other schemes and bare hosts as text", () => {
    for (const text of ["javascript:alert(1)", "ftp://example.com", "example.com", "https://"]) {
      expect(linkSegments(text)).toEqual([{ kind: "text", text }])
    }
  })

  it("leaves sentence punctuation and an unmatched bracket out of the link", () => {
    expect(linkSegments("(see https://example.com/a).")).toEqual([
      { kind: "text", text: "(see " },
      { kind: "link", href: "https://example.com/a", text: "https://example.com/a" },
      { kind: "text", text: ")." },
    ])
    expect(linkSegments("https://example.com/a_(b), ok")).toEqual([
      { kind: "link", href: "https://example.com/a_(b)", text: "https://example.com/a_(b)" },
      { kind: "text", text: ", ok" },
    ])
  })

  it("stops at the first character that cannot be in a URL, such as Japanese text", () => {
    expect(linkSegments("https://example.com/ を見て")).toEqual([
      { kind: "link", href: "https://example.com/", text: "https://example.com/" },
      { kind: "text", text: " を見て" },
    ])
    expect(linkSegments("https://example.com/です")).toEqual([
      { kind: "link", href: "https://example.com/", text: "https://example.com/" },
      { kind: "text", text: "です" },
    ])
  })

  it("never reads HTML: markup stays text", () => {
    expect(linkSegments('<a href="https://x.test">go</a>')).toEqual([
      { kind: "text", text: '<a href="' },
      { kind: "link", href: "https://x.test", text: "https://x.test" },
      { kind: "text", text: '">go</a>' },
    ])
  })
})
