import { describe, expect, it } from "vitest"
import type { SessionReference } from "../src/client/dsh/session"
import {
  createManagedWaitCardModel,
  createManagedWaitCards,
} from "../src/client/managed-waits/card-model"
import type { ManagedWaitHold } from "../src/client/managed-waits/session"
import type { ManagedWait, WaitPanelState } from "../src/client/managed-waits/waits"
import { createElementSeats } from "../src/client/seats"
import { value } from "./support/client"

const wait = (sessionId: string, key = `k-${sessionId}`): ManagedWait => ({
  sessionId,
  rootSessionId: sessionId,
  key,
  name: sessionId,
})

const panel = (
  waits: readonly ManagedWait[],
  expanded: string | undefined,
  collapsed = false,
): WaitPanelState => ({ waits, expanded, collapsed })

function holding() {
  let live = 0
  let retains = 0
  let releases = 0
  const holdSession = (sessionId: string): ManagedWaitHold => {
    retains += 1
    live += 1
    const reference: SessionReference = {
      sessionId,
      release() {
        live -= 1
      },
    }
    return {
      reference,
      release() {
        live -= 1
        releases += 1
      },
    }
  }
  return {
    holdSession,
    live: () => live,
    retains: () => retains,
    releases: () => releases,
  }
}

describe("ManagedWaitCardModel", () => {
  it("keeps one hold for the expanded row while other waits or seats change", () => {
    const waits = value<WaitPanelState>(panel([wait("a"), wait("b")], "a"))
    const seats = createElementSeats()
    const hold = holding()
    const model = createManagedWaitCardModel(waits, seats, hold.holdSession)
    seats.offer("a", {} as HTMLElement)
    const off = model.subscribe(() => {})
    expect(model.getSnapshot()).toMatchObject({ sessionId: "a" })
    expect(hold.live()).toBe(1)
    expect(hold.retains()).toBe(1)
    const reference = model.getSnapshot()?.reference

    waits.set(panel([wait("a"), wait("b"), wait("c")], "a"))
    expect(model.getSnapshot()?.reference).toBe(reference)
    waits.set(panel([wait("a"), wait("c")], "a"))
    expect(model.getSnapshot()?.reference).toBe(reference)
    expect(hold.retains()).toBe(1)
    expect(hold.releases()).toBe(0)
    expect(hold.live()).toBe(1)

    const releaseB = seats.offer("b", {} as HTMLElement)
    waits.set(panel([wait("a"), wait("b"), wait("c")], "b"))
    expect(model.getSnapshot()).toMatchObject({ sessionId: "b" })
    expect(hold.releases()).toBe(1)
    expect(hold.retains()).toBe(2)
    expect(hold.live()).toBe(1)

    releaseB()
    expect(model.getSnapshot()).toBeUndefined()
    expect(hold.live()).toBe(0)

    waits.set(panel([wait("a"), wait("b"), wait("c")], "a"))
    expect(model.getSnapshot()).toMatchObject({ sessionId: "a" })
    expect(hold.live()).toBe(1)
    off()
  })

  it("releases on the last unsubscribe and takes the hold again when used again", () => {
    const waits = value<WaitPanelState>(panel([wait("a")], "a"))
    const seats = createElementSeats()
    const hold = holding()
    const model = createManagedWaitCardModel(waits, seats, hold.holdSession)
    seats.offer("a", {} as HTMLElement)
    const first = model.subscribe(() => {})
    expect(hold.live()).toBe(1)
    first()
    expect(hold.live()).toBe(0)
    expect(model.getSnapshot()).toBeUndefined()
    const second = model.subscribe(() => {})
    expect(hold.live()).toBe(1)
    second()
    expect(hold.live()).toBe(0)
  })
})

describe("createManagedWaitCards", () => {
  it("keeps one model per bot", () => {
    const waits = value<WaitPanelState>(panel([], undefined))
    const seats = createElementSeats()
    const hold = holding()
    const cards = createManagedWaitCards({
      waits: () => waits,
      seats,
      holdSession: hold.holdSession,
    })
    expect(cards.of("a")).toBe(cards.of("a"))
    expect(cards.of("a")).not.toBe(cards.of("b"))
  })
})
