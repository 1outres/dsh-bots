import { describe, expect, it } from "vitest"
import type { BotReadingRecord } from "../src/host/reading/domain"
import { createReadingStore } from "../src/host/reading/store"
import { memoryTable } from "./channels-support"
import { writeQueue } from "./support/storage"

const start = (updatedAt = 10): BotReadingRecord => ({
  read: { kind: "start" },
  asOf: { kind: "start" },
  revision: 0,
  manual: false,
  updatedAt,
})

const existing = (at: number, updatedAt = at): BotReadingRecord => ({
  read: { kind: "time", at },
  asOf: { kind: "time", at },
  revision: 0,
  manual: false,
  updatedAt,
})

function setup() {
  const positions = memoryTable<BotReadingRecord>()
  let now = 10
  const open = () =>
    createReadingStore({
      readingPositions: positions,
      queue: writeQueue(),
      now: () => now,
    })
  return {
    positions,
    open,
    store: open(),
    tick: (value: number) => {
      now = value
    },
  }
}

describe("the records of what the owner read", () => {
  it("gives every listed bot without a record the time record and keeps the others", async () => {
    const { store, positions, tick } = setup()
    await store.create("c3")
    await store.adopt(["a1", "b2"])
    expect(positions.get("a1")).toEqual(existing(10))
    expect(positions.get("b2")).toEqual(existing(10))
    expect(positions.get("c3")).toEqual(start(10))
    tick(20)
    await store.adopt(["a1", "b2", "c3", "d4"])
    expect(positions.get("a1")).toEqual(existing(10))
    expect(positions.get("c3")).toEqual(start(10))
    expect(positions.get("d4")).toEqual(existing(20))
    await store.adopt(["a1", "b2", "c3", "d4"])
    expect(positions.get("d4")).toEqual(existing(20))
  })

  it("starts a new bot with nothing read, and does not replace a record", async () => {
    const { store, positions, tick } = setup()
    await store.create("a1")
    expect(positions.get("a1")).toEqual(start(10))
    tick(20)
    await expect(store.create("a1")).rejects.toThrow(/already has a reading record/)
    expect(positions.get("a1")).toEqual(start(10))
  })

  it("deletes the records of removed bots and keeps the others", async () => {
    const { store, positions } = setup()
    await store.create("a1")
    await store.create("b2")
    await store.purge((botId) => botId === "b2")
    expect(positions.get("a1")).toBeUndefined()
    expect(positions.get("b2")).toEqual(start(10))
  })

  it("stores a changed record and ignores a missing bot", async () => {
    const { store, positions } = setup()
    await store.create("a1")
    const changed: BotReadingRecord = {
      read: { kind: "position", sessionId: "s", seq: 3 },
      asOf: { kind: "position", sessionId: "s", seq: 3 },
      revision: 1,
      manual: true,
      updatedAt: 30,
    }
    await store.save("a1", changed)
    expect(positions.get("a1")).toEqual(changed)
    await store.save("zz", changed)
    expect(positions.get("zz")).toBeUndefined()
  })
})
