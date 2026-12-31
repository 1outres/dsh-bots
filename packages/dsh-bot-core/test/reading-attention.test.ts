import { describe, expect, it } from "vitest"
import {
  type AttentionDocument,
  type AttentionWindow,
  attended,
  createAttentionStore,
  readAttention,
} from "../src/client/reading/attention"

class FakeDocument implements AttentionDocument {
  hidden = false
  focused = true
  private listeners = new Set<() => void>()
  hasFocus(): boolean {
    return this.focused
  }
  addEventListener(_type: string, listener: () => void): void {
    this.listeners.add(listener)
  }
  removeEventListener(_type: string, listener: () => void): void {
    this.listeners.delete(listener)
  }
  change(): void {
    for (const listener of [...this.listeners]) listener()
  }
}

class FakeWindow implements AttentionWindow {
  private listeners = new Set<() => void>()
  addEventListener(_type: string, listener: () => void): void {
    this.listeners.add(listener)
  }
  removeEventListener(_type: string, listener: () => void): void {
    this.listeners.delete(listener)
  }
  change(): void {
    for (const listener of [...this.listeners]) listener()
  }
}

describe("attention", () => {
  it("needs both a visible tab and focus", () => {
    expect(attended({ visible: true, focused: true })).toBe(true)
    expect(attended({ visible: true, focused: false })).toBe(false)
    expect(attended({ visible: false, focused: true })).toBe(false)
  })

  it("reads the document's visibility and focus", () => {
    expect(readAttention({ hidden: false, hasFocus: () => true })).toEqual({
      visible: true,
      focused: true,
    })
    expect(readAttention({ hidden: true, hasFocus: () => true })).toEqual({
      visible: false,
      focused: true,
    })
  })

  it("tells subscribers about visibility, focus and blur changes", () => {
    const doc = new FakeDocument()
    const win = new FakeWindow()
    const store = createAttentionStore(doc, win)
    let changes = 0
    const off = store.subscribe(() => {
      changes += 1
    })
    doc.hidden = true
    doc.change()
    expect(store.getSnapshot()).toEqual({ visible: false, focused: true })
    doc.hidden = false
    doc.focused = false
    win.change()
    expect(store.getSnapshot()).toEqual({ visible: true, focused: false })
    doc.focused = true
    win.change()
    expect(store.getSnapshot()).toEqual({ visible: true, focused: true })
    expect(changes).toBe(3)
    off()
    store.dispose()
  })
})
