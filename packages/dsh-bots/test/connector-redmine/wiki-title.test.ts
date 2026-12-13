import { describe, expect, it } from "vitest"
import { wikiTitle } from "../../src/connector-redmine/host/model/wiki-title"

const REFUSAL =
  "a Redmine wiki page title cannot hold , . / ? ; | or a space; write _ in place of a space"

describe("a Redmine wiki page title", () => {
  it("takes letters, digits and underscores", () => {
    expect(wikiTitle("GuidesSetup")).toBe("GuidesSetup")
    expect(wikiTitle("Guides_Setup_2")).toBe("Guides_Setup_2")
    expect(wikiTitle("設計メモ")).toBe("設計メモ")
  })

  it("takes a title of 255 characters and refuses 256", () => {
    expect(wikiTitle("a".repeat(255))).toHaveLength(255)
    expect(() => wikiTitle("a".repeat(256))).toThrow(
      "a Redmine wiki page title has at most 255 characters",
    )
  })

  it("refuses an empty title", () => {
    expect(() => wikiTitle("")).toThrow("a Redmine wiki page title is needed")
  })

  it("refuses each character Redmine does not allow", () => {
    for (const character of [",", ".", "/", "?", ";", "|"]) {
      expect(() => wikiTitle(`Guides${character}Setup`), character).toThrow(REFUSAL)
    }
  })

  it("refuses a space and other whitespace", () => {
    for (const character of [" ", "\t", "\n", "\u00a0"]) {
      expect(() => wikiTitle(`Guides${character}Setup`), character).toThrow(REFUSAL)
    }
  })
})
