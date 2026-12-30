import { describe, expect, it } from "vitest"
import {
  EMPTY_POOL,
  type Pool,
  type PoolEvent,
  PoolRefusal,
  reducePool,
} from "../../src/connector-phone/host/pool/state"

let marks = 0
const newMark = () => `mark-${++marks}`
const play = (events: readonly PoolEvent[], from: Pool = EMPTY_POOL) =>
  events.reduce((pool, event) => reducePool(pool, event, { now: 7, newMark }), from)
const stateOf = (pool: Pool, phoneId = "p1") =>
  pool.phones.find((phone) => phone.phoneId === phoneId)?.state
const code = (work: () => unknown) => {
  try {
    work()
  } catch (error) {
    if (error instanceof PoolRefusal) return error.code
    throw error
  }
  return "accepted"
}

const enlist = (...phoneIds: string[]): PoolEvent => ({
  type: "enlist",
  phones: phoneIds.map((phoneId) => ({ phoneId, serial: `S-${phoneId}` })),
})
const ready = (phoneId = "p1", androidId = "a1"): PoolEvent => ({
  type: "ready",
  phoneId,
  androidId,
})
const request = (botId: string): PoolEvent => ({ type: "request", botId, reason: "to test" })
const assign = (botId: string, phoneId = "p1"): PoolEvent => ({ type: "assign", phoneId, botId })
const NET = { ssid: "bot-1", vlan: 41 }
const ROUTE: PoolEvent = { type: "route", phoneId: "p1", ...NET }
const LEASED = [enlist("p1"), ready(), request("b1")]

describe("a phone that enters the pool", () => {
  it("must be set up by a person before a bot gets it", () => {
    const pool = play([enlist("p1"), enlist("p1", "p2")])
    expect(pool.phones.map((phone) => phone.phoneId)).toEqual(["p1", "p2"])
    expect(stateOf(pool)).toMatchObject({ kind: "setup", dirty: null, next: null })
    expect(stateOf(play([request("b1")], pool))).toMatchObject({ kind: "setup" })
    expect(stateOf(play([ready()], pool))).toMatchObject({ kind: "free" })
  })

  it("goes to the bot that waits longest, then to the owner's choice first", () => {
    const waiting = play([enlist("p1", "p2"), request("b1"), request("b2")])
    expect(waiting.waiting.map((entry) => entry.botId)).toEqual(["b1", "b2"])
    const first = play([ready("p2")], waiting)
    expect(stateOf(first, "p2")).toMatchObject({ kind: "leased", botId: "b1", route: null })
    expect(first.waiting.map((entry) => entry.botId)).toEqual(["b2"])
    const chosen = play([assign("b3", "p1"), ready("p1")], first)
    expect(stateOf(chosen, "p1")).toMatchObject({ kind: "leased", botId: "b3" })
  })
})

describe("one phone for one bot", () => {
  it("lends a phone to one bot and never takes it away for another", () => {
    const pool = play(LEASED)
    expect(stateOf(pool)).toMatchObject({ kind: "leased", botId: "b1" })
    expect(stateOf(play([request("b2")], pool))).toMatchObject({ kind: "leased", botId: "b1" })
    expect(code(() => play([assign("b2")], pool))).toBe("phone_in_use")
  })

  it("gives a bot no second phone, by request or by the owner", () => {
    const pool = play([...LEASED, enlist("p2"), ready("p2", "a2")])
    expect(code(() => play([request("b1")], pool))).toBe("bot_has_phone")
    expect(code(() => play([assign("b1", "p2")], pool))).toBe("bot_has_phone")
    const kept = play([{ type: "release", phoneId: "p1" }], pool)
    expect(code(() => play([assign("b1", "p2")], kept))).toBe("bot_has_phone")
    const reserved = play([enlist("p1", "p2"), assign("b1", "p1")])
    expect(code(() => play([assign("b1", "p2")], reserved))).toBe("bot_has_phone")
    expect(code(() => play([request("b1")], reserved))).toBe("bot_has_phone")
  })

  it("keeps one request per bot, and forgets it when the owner declines or assigns", () => {
    const pool = play([request("b1")])
    expect(code(() => play([request("b1")], pool))).toBe("already_waiting")
    expect(play([{ type: "decline", botId: "b1" }], pool).waiting).toEqual([])
    expect(play([enlist("p1"), ready()], pool).waiting).toEqual([])
    expect(play([enlist("p1"), assign("b1")], pool).waiting).toEqual([])
  })
})

describe("the data on a phone", () => {
  const kept = () => play([...LEASED, ROUTE, { type: "release", phoneId: "p1" }])

  it("stays after a release, for the same bot only", () => {
    expect(stateOf(kept())).toMatchObject({ kind: "kept", botId: "b1" })
    const waiting = play([request("b2")], kept())
    expect(stateOf(waiting)).toMatchObject({ kind: "kept", botId: "b1" })
    expect(waiting.waiting.map((entry) => entry.botId)).toEqual(["b2"])
    const back = play([request("b1")], kept())
    expect(stateOf(back)).toMatchObject({ kind: "leased", botId: "b1", route: NET })
    expect(stateOf(back)).toMatchObject({ installation: { androidId: "a1" } })
  })

  it("is erased before another bot gets the phone", () => {
    const pool = play([assign("b2")], kept())
    expect(stateOf(pool)).toMatchObject({
      kind: "setup",
      dirty: { androidId: "a1" },
      next: "b2",
    })
    expect(code(() => play([ready("p1", "a1")], pool))).toBe("not_reset")
    const reset = play([ready("p1", "a9")], pool)
    expect(stateOf(reset)).toMatchObject({
      kind: "leased",
      botId: "b2",
      route: null,
      installation: { androidId: "a9" },
    })
  })

  it("gets a new mark for every setup", () => {
    const first = stateOf(play([enlist("p1")]))
    const second = stateOf(play([assign("b2")], kept()))
    if (first?.kind !== "setup" || second?.kind !== "setup") throw new Error("not in setup")
    expect(second.mark).not.toBe(first.mark)
    expect(second.dirty?.mark).not.toBe(second.mark)
  })

  it("is given up only after a release", () => {
    expect(code(() => play([{ type: "erase", phoneId: "p1" }], play(LEASED)))).toBe("phone_in_use")
    expect(stateOf(play([{ type: "erase", phoneId: "p1" }], kept()))).toMatchObject({
      kind: "setup",
      dirty: { androidId: "a1" },
      next: null,
    })
  })

  it("must be erased when its bot is deleted, whatever state the phone is in", () => {
    const forget: PoolEvent = { type: "forget-bot", botId: "b1" }
    for (const pool of [play(LEASED), kept()]) {
      expect(stateOf(play([forget], pool))).toMatchObject({
        kind: "setup",
        dirty: { androidId: "a1" },
      })
    }
    const broken = play([...LEASED, { type: "withdraw", phoneId: "p1", why: "broken" }, forget])
    expect(stateOf(broken)).toMatchObject({
      kind: "out",
      why: "broken",
      before: { kind: "setup", dirty: { androidId: "a1" } },
    })
    const reserved = play([enlist("p1"), assign("b1"), request("b9"), forget])
    expect(stateOf(reserved)).toMatchObject({ kind: "setup", next: null })
    expect(play([request("b1"), forget]).waiting).toEqual([])
  })
})

describe("a broken or retired phone", () => {
  const broken = () => play([...LEASED, { type: "withdraw", phoneId: "p1", why: "broken" }])

  it("is lent to nobody, and comes back as it was", () => {
    expect(code(() => play([assign("b2")], broken()))).toBe("phone_out")
    expect(code(() => play([ready()], broken()))).toBe("phone_out")
    expect(code(() => play([request("b1")], broken()))).toBe("bot_has_phone")
    expect(stateOf(play([{ type: "restore", phoneId: "p1" }], broken()))).toMatchObject({
      kind: "leased",
      botId: "b1",
    })
  })

  it("frees its bot for another phone when the owner gives the data up", () => {
    const pool = play(
      [{ type: "erase", phoneId: "p1" }, enlist("p2"), ready("p2", "a2"), request("b1")],
      broken(),
    )
    expect(stateOf(pool, "p2")).toMatchObject({ kind: "leased", botId: "b1" })
    expect(stateOf(play([{ type: "restore", phoneId: "p1" }], pool))).toMatchObject({
      kind: "setup",
      dirty: { androidId: "a1" },
    })
  })

  it("goes to a waiting bot when it comes back free", () => {
    const pool = play([
      enlist("p1"),
      ready(),
      { type: "withdraw", phoneId: "p1", why: "retired" },
      request("b1"),
      { type: "restore", phoneId: "p1" },
    ])
    expect(stateOf(pool)).toMatchObject({ kind: "leased", botId: "b1" })
  })
})

describe("the network of a phone", () => {
  it("is confirmed for each bot anew", () => {
    const routed = play([...LEASED, ROUTE])
    expect(stateOf(routed)).toMatchObject({ kind: "leased", route: NET })
    expect(code(() => play([ROUTE], play([enlist("p1")])))).toBe("phone_not_lent")
  })
})

describe("what is kept to reach a phone", () => {
  const recordOf = (pool: Pool) => pool.phones[0]
  const link = (online: boolean): PoolEvent => ({ type: "link", phoneId: "p1", online })
  const moved: PoolEvent = { type: "enlist", phones: [{ phoneId: "p1", serial: "S9" }] }

  it("follows the settings, but not while the phone may be online", () => {
    const pool = play([...LEASED, link(true)])
    expect(recordOf(pool)).toMatchObject({ serial: "S-p1", online: true })
    expect(recordOf(play([moved], pool))).toMatchObject({ serial: "S-p1", online: true })
    expect(recordOf(play([link(false), moved], pool))).toMatchObject({
      serial: "S9",
      online: false,
    })
  })

  it("does not touch the time of the phone's state", () => {
    const pool = play(LEASED)
    const later = reducePool(pool, link(true), { now: 99, newMark })
    expect(recordOf(later)?.since).toBe(recordOf(pool)?.since)
    const released = play([{ type: "release", phoneId: "p1" }], later)
    expect(recordOf(released)).toMatchObject({ online: true, serial: "S-p1" })
  })
})

it("refuses an event about a phone it does not know", () => {
  expect(code(() => play([ready("p9")]))).toBe("unknown_phone")
})
