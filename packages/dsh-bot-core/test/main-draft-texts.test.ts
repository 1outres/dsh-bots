import { afterEach, describe, expect, it, vi } from "vitest"
import {
  createDraftTextStore,
  parseDraftTexts,
  withDraftText,
} from "../src/client/main-input/draft-texts"

const KEY = "dsh-bots:test-drafts"

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial))
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, text: string) => {
      data.set(key, text)
    },
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("draft texts", () => {
  it("keeps one text per bot and drops a bot whose text is empty", () => {
    expect(withDraftText({ a: "x" }, "b", "y")).toEqual({ a: "x", b: "y" })
    expect(withDraftText({ a: "x", b: "y" }, "a", "")).toEqual({ b: "y" })
    expect(withDraftText({ a: "x" }, "a", "z")).toEqual({ a: "z" })
  })

  it("accepts an object of strings and refuses anything else", () => {
    expect(parseDraftTexts({ a: "x" })).toEqual({ a: "x" })
    expect(() => parseDraftTexts(["x"])).toThrow()
    expect(() => parseDraftTexts(null)).toThrow()
    expect(() => parseDraftTexts({ a: 1 })).toThrow()
  })
})

describe("draft text store", () => {
  it("restores what an earlier page saved, per bot", () => {
    vi.stubGlobal("localStorage", memoryStorage({ [KEY]: '{"a":"hello"}' }))
    const store = createDraftTextStore(KEY)
    expect(store.textOf("a")).toBe("hello")
    expect(store.textOf("b")).toBe("")
  })

  it("saves a text, and forgets it once it is empty", () => {
    const storage = memoryStorage()
    vi.stubGlobal("localStorage", storage)
    const store = createDraftTextStore(KEY)
    store.save("a", "draft")
    expect(storage.data.get(KEY)).toBe('{"a":"draft"}')
    store.save("a", "")
    expect(storage.data.get(KEY)).toBe("{}")
    expect(store.textOf("a")).toBe("")
  })
})
