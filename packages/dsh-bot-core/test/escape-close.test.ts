import { describe, expect, it } from "vitest"
import { closesOnEscape, panelEntryId } from "../src/client/shell/escape-close"
import { connectorPanel, NOTES_PANEL } from "../src/client/shell/side-panels"

const key = { key: "Escape", defaultPrevented: false, isComposing: false }
const plain = { editable: false, withinShell: true }
const open = { panelOpen: true, covered: false }

describe("closesOnEscape", () => {
  it("closes an open panel on a plain Escape inside the shell", () => {
    expect(closesOnEscape(key, plain, open)).toBe(true)
  })

  it("leaves other keys, handled events and composing text alone", () => {
    expect(closesOnEscape({ ...key, key: "Enter" }, plain, open)).toBe(false)
    expect(closesOnEscape({ ...key, defaultPrevented: true }, plain, open)).toBe(false)
    expect(closesOnEscape({ ...key, isComposing: true }, plain, open)).toBe(false)
  })

  it("leaves Escape to a field being edited", () => {
    expect(closesOnEscape(key, { ...plain, editable: true }, open)).toBe(false)
  })

  it("leaves Escape to dialogs and anything outside the shell", () => {
    expect(closesOnEscape(key, { ...plain, withinShell: false }, open)).toBe(false)
    expect(closesOnEscape(key, plain, { ...open, covered: true })).toBe(false)
  })

  it("does nothing without an open panel", () => {
    expect(closesOnEscape(key, plain, { ...open, panelOpen: false })).toBe(false)
  })
})

describe("panelEntryId", () => {
  it("names the menu entry that opened the panel", () => {
    expect(panelEntryId(NOTES_PANEL)).toBe("bot-core.notes")
    expect(panelEntryId(connectorPanel("desktop"))).toBe("connector:desktop")
  })
})
