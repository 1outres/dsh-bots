import { describe, expect, it } from "vitest"
import { createUnreadStore } from "../src/client/main-view/unread"

describe("Main unread store", () => {
  it("keeps a count per bot and deletes a bot that reaches zero", () => {
    const store = createUnreadStore()
    let notified = 0
    store.subscribe(() => {
      notified += 1
    })
    store.report("a", 2)
    expect(store.getSnapshot()).toEqual({ a: 2 })
    store.report("b", 1)
    expect(store.getSnapshot()).toEqual({ a: 2, b: 1 })
    store.report("a", 0)
    expect(store.getSnapshot()).toEqual({ b: 1 })
    expect(notified).toBe(3)
  })

  it("does not notify when the count does not change", () => {
    const store = createUnreadStore()
    let notified = 0
    store.subscribe(() => {
      notified += 1
    })
    store.report("a", 0)
    store.report("a", 2)
    store.report("a", 2)
    store.report("a", 0)
    store.report("a", 0)
    expect(notified).toBe(2)
  })
})
