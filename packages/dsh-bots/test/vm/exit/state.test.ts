import { describe, expect, it } from "vitest"
import {
  type ExitEvent,
  type ExitState,
  initialExit,
  reduceExit,
  usable,
} from "../../../src/vm/host/exit/state"
import { exitRecord } from "./support"

const NEW = initialExit(exitRecord())
const run = (...events: ExitEvent[]) => events.reduce(reduceExit, NEW)
const passed = (attempt: number): ExitEvent => ({
  type: "passed",
  attempt,
  address: "198.51.100.7",
  relay: "192.0.2.1",
  at: 9,
})
const up = (attempt: number): ExitState => ({
  kind: "up",
  attempt,
  address: "198.51.100.7",
  relay: "192.0.2.1",
  at: 9,
})

describe("the state of an exit", () => {
  it("starts absent, or in the quarantine its record keeps", () => {
    expect(NEW).toEqual({ kind: "absent", attempt: 0 })
    const quarantine = { reason: "rules changed", at: 3 }
    expect(initialExit(exitRecord({ quarantine }))).toEqual({
      kind: "quarantined",
      attempt: 0,
      reason: "rules changed",
    })
  })

  it("goes from absent to up through the lock", () => {
    expect(run({ type: "start" })).toEqual({ kind: "starting", attempt: 1 })
    expect(run({ type: "start" }, { type: "found-locked", attempt: 1 }, passed(1))).toEqual(up(1))
  })

  it("goes down and comes back on its own", () => {
    const down = run({ type: "start" }, passed(1), {
      type: "outage",
      attempt: 1,
      reason: "no handshake",
    })
    expect(down).toEqual({ kind: "down", attempt: 1, reason: "no handshake" })
    expect(reduceExit(down, passed(1))).toEqual(up(1))
  })

  it("does not take the result of an earlier attempt", () => {
    const locked = run({ type: "start" }, { type: "lock" })
    expect(locked).toEqual({ kind: "locked", attempt: 2 })
    expect(reduceExit(locked, passed(1))).toBe(locked)
    const again = reduceExit(locked, { type: "start" })
    expect(reduceExit(again, passed(1))).toBe(again)
    expect(reduceExit(again, { type: "outage", attempt: 1, reason: "x" })).toBe(again)
    expect(reduceExit(again, passed(3))).toEqual(up(3))
  })

  it("takes a leak of any attempt", () => {
    const again = run({ type: "start" }, { type: "start" })
    expect(reduceExit(again, { type: "leak", reason: "rules changed" })).toMatchObject({
      kind: "quarantined",
      reason: "rules changed",
    })
  })

  it("stays in quarantine until the owner clears it", () => {
    const held = run({ type: "start" }, passed(1), { type: "leak", reason: "rules changed" })
    for (const event of [
      passed(1),
      { type: "start" },
      { type: "lock" },
      { type: "outage", attempt: 1, reason: "x" },
      { type: "leak", reason: "later" },
      { type: "gone" },
    ] satisfies ExitEvent[]) {
      expect(reduceExit(held, event)).toBe(held)
    }
    const cleared = reduceExit(held, { type: "cleared" })
    expect(cleared).toEqual({ kind: "absent", attempt: 3 })
    expect(reduceExit(cleared, passed(1))).toBe(cleared)
  })

  it("does not come up without being started", () => {
    expect(run(passed(0))).toBe(NEW)
  })

  it("does not clear anything but a quarantine", () => {
    expect(reduceExit(up(1), { type: "cleared" })).toEqual(up(1))
  })

  it("is usable only while it is up", () => {
    expect(usable(up(1))).toBe(true)
    for (const kind of ["absent", "starting", "locked"] as const) {
      expect(usable({ kind, attempt: 1 })).toBe(false)
    }
    expect(usable({ kind: "down", attempt: 1, reason: "x" })).toBe(false)
    expect(usable({ kind: "quarantined", attempt: 1, reason: "x" })).toBe(false)
  })
})
