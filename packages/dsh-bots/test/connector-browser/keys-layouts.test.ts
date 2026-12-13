import { describe, expect, it } from "vitest"
import { HelperProtocolError } from "../../src/connector-browser/host/helper/protocol"
import { characterKeys } from "../../src/connector-browser/host/keys/characters"
import { parseKeyStroke, parseKeyStrokes } from "../../src/connector-browser/host/keys/chords"
import { eventsOfStroke, MODIFIER_BITS } from "../../src/connector-browser/host/keys/events"
import { JIS, layoutOf, US } from "../../src/connector-browser/host/keys/layouts"
import { parseKeysReply } from "../../src/connector-browser/host/keys/protocol"
import { strokesOfText } from "../../src/connector-browser/host/keys/text"

const PRINTABLE_ASCII = Array.from({ length: 95 }, (_, index) => String.fromCharCode(32 + index))

const typed = (layout: typeof US, text: string) => {
  const result = strokesOfText(layout, text)
  if (result.kind !== "typed") throw new Error(`cannot type ${text}`)
  return result.strokes
}

const firstStroke = (layout: typeof US, text: string) => {
  const [stroke] = typed(layout, text)
  if (stroke === undefined) throw new Error(`no key for ${text}`)
  return stroke
}

const downOf = (events: readonly { type: string; code: string }[], code: string) =>
  events.find((event) => event.type !== "keyUp" && event.code === code) as
    | { text?: string; key: string; keyCode: number }
    | undefined

describe.each([US, JIS])("the $id layout", (layout) => {
  it("has a key for every printable ASCII character and no other character", () => {
    expect([...characterKeys(layout).keys()].sort()).toEqual([...PRINTABLE_ASCII].sort())
  })

  it("types every printable ASCII character, newline and tab", () => {
    for (const character of PRINTABLE_ASCII) {
      const stroke = firstStroke(layout, character)
      const down = downOf(eventsOfStroke(layout, stroke), stroke.code)
      expect(down?.text, character).toBe(character)
    }
    expect(typed(layout, "\n")).toEqual([{ code: "Enter", modifiers: [] }])
    expect(typed(layout, "\t")).toEqual([{ code: "Tab", modifiers: [] }])
  })
})

describe("the values that Chrome on Linux reports for a JIS keyboard (XKB jp106)", () => {
  it.each([
    ["Digit2", "2", '"', 50],
    ["Digit0", "0", "~", 48],
    ["Minus", "-", "=", 189],
    ["Equal", "^", "~", 187],
    ["IntlYen", "\\", "|", 220],
    ["BracketLeft", "@", "`", 219],
    ["BracketRight", "[", "{", 221],
    ["Semicolon", ";", "+", 186],
    ["Quote", ":", "*", 186],
    ["Backslash", "]", "}", 220],
    ["IntlRo", "\\", "_", 220],
    ["CapsLock", "Alphanumeric", "CapsLock", 20],
  ])("%s is %s, %s with Shift, and key code %i", (code, key, shiftKey, keyCode) => {
    expect(JIS.keys[code]).toMatchObject({ key, shiftKey, keyCode })
  })

  it.each([
    ["Backquote", "ZenkakuHankaku", 244],
    ["Convert", "Convert", 28],
    ["NonConvert", "NonConvert", 29],
    ["KanaMode", "HiraganaKatakana", 0],
    ["Lang1", "HangulMode", 21],
    ["Lang2", "HanjaMode", 25],
  ])("%s is %s with key code %i and makes no character", (code, key, keyCode) => {
    expect(JIS.keys[code]).toEqual({ key, keyCode })
  })

  it("has no IntlBackslash, which a JIS keyboard does not have", () => {
    expect(JIS.keys.IntlBackslash).toBeUndefined()
  })

  it("types ~ with Shift+Equal, as a Windows guest with a JIS keyboard expects", () => {
    expect(characterKeys(JIS).get("~")).toEqual({ code: "Equal", shift: true })
  })

  it("sends no text for a key whose shifted name is not a character", () => {
    const [down] = eventsOfStroke(JIS, { code: "CapsLock", modifiers: ["Shift"] }).filter(
      (event) => event.code === "CapsLock",
    )
    expect(down).toMatchObject({ type: "rawKeyDown", key: "CapsLock", keyCode: 20, text: "" })
  })

  it("sends the half-width and full-width key without text", () => {
    const [down] = eventsOfStroke(JIS, { code: "Backquote", modifiers: [] })
    expect(down).toMatchObject({ type: "rawKeyDown", key: "ZenkakuHankaku", text: "" })
  })
})

describe("turning text into key strokes", () => {
  it("puts Shift on the characters of the shifted row", () => {
    expect(typed(JIS, "!")).toEqual([{ code: "Digit1", modifiers: ["Shift"] }])
    expect(typed(JIS, "1")).toEqual([{ code: "Digit1", modifiers: [] }])
    expect(typed(JIS, "a")).toEqual([{ code: "KeyA", modifiers: [] }])
    expect(typed(JIS, "A")).toEqual([{ code: "KeyA", modifiers: ["Shift"] }])
  })

  it("uses the preferred key when two keys make the same character", () => {
    expect(characterKeys(JIS).get("\\")).toEqual({ code: "IntlYen", shift: false })
    expect(characterKeys(JIS).get("|")).toEqual({ code: "IntlYen", shift: true })
    expect(characterKeys(JIS).get("_")).toEqual({ code: "IntlRo", shift: true })
    expect(characterKeys(US).get("\\")).toEqual({ code: "Backslash", shift: false })
  })

  it("names every character it cannot type once", () => {
    const result = strokesOfText(US, "aé→é🙂\r")
    expect(result).toEqual({ kind: "unknown", characters: ["é", "→", "🙂", "\r"] })
  })

  it("does not use the number pad for typing", () => {
    expect(typed(US, "7")).toEqual([{ code: "Digit7", modifiers: [] }])
    expect(typed(US, "+")).toEqual([{ code: "Equal", modifiers: ["Shift"] }])
  })
})

describe("reading the keys of a call", () => {
  it("reads modifiers and a code", () => {
    expect(parseKeyStroke(JIS, "Shift+IntlRo")).toEqual({
      code: "IntlRo",
      modifiers: ["Shift"],
    })
    expect(parseKeyStroke(US, "Control+KeyC")).toEqual({ code: "KeyC", modifiers: ["Control"] })
    expect(parseKeyStroke(JIS, "Lang1")).toEqual({ code: "Lang1", modifiers: [] })
    expect(parseKeyStroke(US, "ShiftLeft")).toEqual({ code: "ShiftLeft", modifiers: [] })
  })

  it("keeps every modifier once and in the same order", () => {
    expect(parseKeyStroke(US, "Meta+Alt+Control+Shift+KeyA")).toEqual({
      code: "KeyA",
      modifiers: ["Shift", "Control", "Alt", "Meta"],
    })
    expect(parseKeyStrokes(US, ["Enter", "Shift+Tab"])).toEqual([
      { code: "Enter", modifiers: [] },
      { code: "Tab", modifiers: ["Shift"] },
    ])
  })

  it("refuses an empty key, an unknown modifier, a repeated modifier and an unknown code", () => {
    for (const value of ["", "Shift+", "+Enter", "Ctrl+KeyC", "shift+KeyA", "Shift"]) {
      expect(() => parseKeyStroke(US, value)).toThrow(/modifier|not a key|empty/)
    }
    expect(() => parseKeyStroke(US, "Shift+Shift+KeyA")).toThrow(/twice/)
    expect(() => parseKeyStroke(US, "KeyZz")).toThrow(/not a key of the us layout/)
    expect(() => parseKeyStroke(US, "IntlRo")).toThrow(/not a key of the us layout/)
    expect(() => parseKeyStroke(JIS, "shiftKey:KeyA")).toThrow()
  })
})

describe("turning key strokes into key events", () => {
  it("uses the modifier bits of the CDP protocol", () => {
    expect(MODIFIER_BITS).toEqual({ Alt: 1, Control: 2, Meta: 4, Shift: 8 })
  })

  it("presses the modifiers, then the key, and releases them the other way round", () => {
    expect(eventsOfStroke(US, { code: "KeyA", modifiers: ["Shift"] })).toEqual([
      {
        type: "rawKeyDown",
        key: "Shift",
        code: "ShiftLeft",
        keyCode: 16,
        location: 1,
        modifiers: 8,
        text: "",
      },
      {
        type: "keyDown",
        key: "A",
        code: "KeyA",
        keyCode: 65,
        location: 0,
        modifiers: 8,
        text: "A",
      },
      { type: "keyUp", key: "A", code: "KeyA", keyCode: 65, location: 0, modifiers: 8 },
      { type: "keyUp", key: "Shift", code: "ShiftLeft", keyCode: 16, location: 1, modifiers: 0 },
    ])
  })

  it("presses Shift before Control and clears the text while Control is down", () => {
    expect(eventsOfStroke(US, { code: "KeyC", modifiers: ["Control", "Shift"] })).toEqual([
      {
        type: "rawKeyDown",
        key: "Shift",
        code: "ShiftLeft",
        keyCode: 16,
        location: 1,
        modifiers: 8,
        text: "",
      },
      {
        type: "rawKeyDown",
        key: "Control",
        code: "ControlLeft",
        keyCode: 17,
        location: 1,
        modifiers: 10,
        text: "",
      },
      {
        type: "rawKeyDown",
        key: "C",
        code: "KeyC",
        keyCode: 67,
        location: 0,
        modifiers: 10,
        text: "",
      },
      { type: "keyUp", key: "C", code: "KeyC", keyCode: 67, location: 0, modifiers: 10 },
      {
        type: "keyUp",
        key: "Control",
        code: "ControlLeft",
        keyCode: 17,
        location: 1,
        modifiers: 8,
      },
      { type: "keyUp", key: "Shift", code: "ShiftLeft", keyCode: 16, location: 1, modifiers: 0 },
    ])
  })

  it("gives Enter the carriage return and leaves keys like Tab without text", () => {
    const enter = eventsOfStroke(US, { code: "Enter", modifiers: [] })
    expect(enter[0]).toMatchObject({ type: "keyDown", key: "Enter", keyCode: 13, text: "\r" })
    expect(enter[1]).toEqual({
      type: "keyUp",
      key: "Enter",
      code: "Enter",
      keyCode: 13,
      location: 0,
      modifiers: 0,
    })
    const tab = eventsOfStroke(US, { code: "Tab", modifiers: [] })
    expect(tab[0]).toMatchObject({ type: "rawKeyDown", key: "Tab", text: "" })
  })

  it("marks the keys of the number pad", () => {
    expect(firstStroke(US, "7")).toEqual({ code: "Digit7", modifiers: [] })
    const [numpad] = eventsOfStroke(US, { code: "Numpad7", modifiers: [] })
    expect(numpad).toMatchObject({ key: "Home", keyCode: 36, location: 3 })
    const shifted = eventsOfStroke(US, { code: "Numpad7", modifiers: ["Shift"] })
    expect(shifted[1]).toMatchObject({ key: "7", keyCode: 103, location: 3, text: "7" })
  })

  it("finds the layout by its id", () => {
    expect(layoutOf("us")).toBe(US)
    expect(layoutOf("jis")).toBe(JIS)
  })
})

describe("reading the answer of the keys helper", () => {
  it("reads a located tab, a count and a closed failure", () => {
    expect(parseKeysReply({ located: { origin: "https://example.com" } })).toEqual({
      kind: "located",
      origin: "https://example.com",
    })
    expect(parseKeysReply({ done: { count: 3 } })).toEqual({ kind: "done", count: 3 })
    expect(parseKeysReply({ error: "not-found" })).toEqual({ kind: "error", code: "not-found" })
  })

  it("refuses an unknown line, an unknown failure and a malformed answer", () => {
    for (const value of [
      { hello: true },
      { error: "something" },
      { done: { count: -1 } },
      { done: { count: 1.5 } },
      { located: { origin: "null" } },
      { done: { count: 1 }, other: 1 },
      [1, 2],
      "text",
    ]) {
      expect(() => parseKeysReply(value)).toThrow(HelperProtocolError)
    }
  })
})
