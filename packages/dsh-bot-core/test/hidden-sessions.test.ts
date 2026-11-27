import { describe, expect, it, vi } from "vitest"
import { hiddenSessionIds, hiddenSessions, sameSessionIds } from "../src/client/hidden-sessions"
import { createStore } from "../src/client/observable"
import type { BotsState } from "../src/client/session-classification"
import type { BotsSnapshot, BotView } from "../src/shared/bots"
import { creating } from "./support/client"

const bot = (id: string, mainSessionId: string, sessionIds: string[] = []): BotView => ({
  id,
  name: id,
  avatar: { kind: "character", character: "capsule", color: "#6366F1" },
  mainSessionId,
  mainStartedAt: 0,
  timezone: "UTC",
  busyDelivery: "steer",
  sessionIds,
  formerMainIds: [],
  toolExecution: "native",
  createdAt: 0,
})

const snapshot = (bots: BotView[], creatingIds: string[] = []): BotsSnapshot => ({
  bots,
  pending: [creating("c", creatingIds)],
  preparingSessionIds: [],
})

describe("hiddenSessionIds", () => {
  it("holds the sessions of listed bots and of bots being created", () => {
    const state: BotsState = {
      status: "ready",
      snapshot: snapshot([bot("a", "m1", ["s1"])], ["c1"]),
    }
    expect([...hiddenSessionIds(state)].sort()).toEqual(["c1", "m1", "s1"])
  })

  it("keeps the last snapshot's sessions while reconnecting", () => {
    const state: BotsState = { status: "reconnecting", snapshot: snapshot([bot("a", "m1")]) }
    expect([...hiddenSessionIds(state)]).toEqual(["m1"])
  })

  it("is empty without a snapshot", () => {
    const states: BotsState[] = [
      { status: "loading" },
      { status: "unavailable" },
      { status: "failed", error: "boom" },
    ]
    for (const state of states) expect(hiddenSessionIds(state).size).toBe(0)
  })
})

describe("sameSessionIds", () => {
  it("compares the ids, not the order or the identity", () => {
    expect(sameSessionIds(new Set(["a", "b"]), new Set(["b", "a"]))).toBe(true)
    expect(sameSessionIds(new Set(), new Set())).toBe(true)
    expect(sameSessionIds(new Set(["a"]), new Set(["a", "b"]))).toBe(false)
    expect(sameSessionIds(new Set(["a", "b"]), new Set(["a", "c"]))).toBe(false)
  })
})

describe("hiddenSessions", () => {
  it("follows the bots state and keeps its snapshot while the ids do not change", () => {
    const bots = createStore<BotsState>({ status: "loading" })
    const source = hiddenSessions(bots)
    const listener = vi.fn()
    source.subscribe(listener)
    const empty = source.getSnapshot()
    expect(empty.size).toBe(0)

    bots.set({ status: "failed", error: "boom" })
    expect(source.getSnapshot()).toBe(empty)
    expect(listener).not.toHaveBeenCalled()

    bots.set({ status: "ready", snapshot: snapshot([bot("a", "m1")]) })
    const listed = source.getSnapshot()
    expect([...listed]).toEqual(["m1"])
    expect(listener).toHaveBeenCalledTimes(1)

    bots.set({ status: "reconnecting", snapshot: snapshot([bot("a", "m1")]) })
    expect(source.getSnapshot()).toBe(listed)
    expect(listener).toHaveBeenCalledTimes(1)

    bots.set({ status: "ready", snapshot: snapshot([bot("a", "m1", ["s1"])]) })
    expect([...source.getSnapshot()].sort()).toEqual(["m1", "s1"])
    expect(listener).toHaveBeenCalledTimes(2)
  })
})
