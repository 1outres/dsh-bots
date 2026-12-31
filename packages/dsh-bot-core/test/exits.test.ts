import { describe, expect, it } from "vitest"
import { EXITS_DOMAIN } from "../src/host/exits/domain"
import {
  type BotRouteRecord,
  chooseRoute,
  clearQuarantine,
  dropRotation,
  type ExitRecord,
  failRotation,
  finishRotation,
  forgetRetired,
  holdBot,
  type KeyRotation,
  quarantineExit,
  sameRoute,
  startRotation,
} from "../src/shared/exits"

const DIRECT = { kind: "direct" } as const
const TOKYO = { kind: "exit", exitId: "tokyo" } as const
const OSAKA = { kind: "exit", exitId: "osaka" } as const
const KEY = "hSDwCYkwp1R0i33ctD73Wg2/Og0mOBr066SpjqqbTmo="

const record: BotRouteRecord = {
  route: TOKYO,
  releasedFrom: null,
  hold: null,
  revision: 1,
  updatedAt: 5,
}
const exit: ExitRecord = {
  label: "Tokyo",
  publicKey: KEY,
  address: "10.64.1.2",
  relay: { address: "192.0.2.1", port: 51820, publicKey: KEY },
  links: [{ botId: "a1", network: "dshx-1", slot: 1 }],
  quarantine: null,
  abandoned: [],
  createdAt: 5,
}

describe("choosing a bot's route", () => {
  it("starts at revision 1", () => {
    expect(chooseRoute(undefined, DIRECT, { heldExit: null, now: 5 })).toEqual({
      route: DIRECT,
      releasedFrom: null,
      hold: null,
      revision: 1,
      updatedAt: 5,
    })
  })

  it("names the exit the VM is released from when the owner picks the direct route", () => {
    expect(chooseRoute(record, DIRECT, { heldExit: "tokyo", now: 9 })).toEqual({
      route: DIRECT,
      releasedFrom: "tokyo",
      hold: null,
      revision: 2,
      updatedAt: 9,
    })
  })

  it("releases nothing when the owner picks an exit", () => {
    expect(chooseRoute(record, OSAKA, { heldExit: "tokyo", now: 9 }).releasedFrom).toBeNull()
  })

  it("tells routes apart by their exit", () => {
    expect(sameRoute(DIRECT, { kind: "direct" })).toBe(true)
    expect(sameRoute(TOKYO, { kind: "exit", exitId: "tokyo" })).toBe(true)
    expect(sameRoute(TOKYO, OSAKA)).toBe(false)
    expect(sameRoute(TOKYO, DIRECT)).toBe(false)
  })
})

describe("holding a bot or an exit", () => {
  const first = { reason: "another address", at: 7 }
  const later = { reason: "later", at: 8 }

  it("keeps the first reason", () => {
    expect(holdBot(record, first)).toEqual({ ...record, hold: first })
    expect(holdBot(holdBot(record, first), later).hold).toEqual(first)
    expect(quarantineExit(exit, first)).toEqual({ ...exit, quarantine: first })
    expect(quarantineExit(quarantineExit(exit, first), later).quarantine).toEqual(first)
  })

  it("ends only when the owner decides again", () => {
    expect(
      chooseRoute(holdBot(record, first), TOKYO, { heldExit: "tokyo", now: 9 }).hold,
    ).toBeNull()
    expect(clearQuarantine(quarantineExit(exit, first))).toEqual(exit)
  })
})

describe("changing the key of an exit", () => {
  const next: KeyRotation = {
    publicKey: "3p7bfXt9wbTTW2HC7OQ1Nz+DQ8hbeGdNrfx+FG+IK08=",
    address: "10.64.1.3",
    relay: { address: "192.0.2.9", port: 51820, publicKey: KEY },
    at: 7,
    failure: null,
  }

  it("keeps the exit's own key until the new one passed", () => {
    const started = startRotation(exit, next)
    expect(started).toMatchObject({ publicKey: KEY, rotation: next })
    expect(failRotation(started, "no handshake")).toMatchObject({
      publicKey: KEY,
      rotation: { ...next, failure: "no handshake" },
    })
    expect(dropRotation(started)).toEqual(exit)
  })

  it("changes everything of the key at once, and remembers the old one", () => {
    const left = { place: "p", url: "https://old", at: 1 }
    const done = finishRotation({ ...startRotation(exit, next), abandoned: [left] }, 9)
    expect(done).toMatchObject({
      publicKey: next.publicKey,
      address: next.address,
      relay: next.relay,
      abandoned: [],
      retired: [{ publicKey: KEY, at: 9 }],
    })
    expect(done).not.toHaveProperty("rotation")
    const back = finishRotation(startRotation(done, { ...next, publicKey: KEY }), 11)
    expect(back.retired).toEqual([{ publicKey: next.publicKey, at: 11 }])
    expect(forgetRetired(back, next.publicKey).retired).toEqual([])
  })

  it("keeps a gateway that was left behind after the new key came, since it may have it", () => {
    const early = { place: "p", url: "https://old", at: 6 }
    const late = { place: "q", url: "https://older", at: 8 }
    const done = finishRotation({ ...startRotation(exit, next), abandoned: [early, late] }, 9)
    expect(done.abandoned).toEqual([late])
  })

  it("retires nothing when only the VPN server changes", () => {
    const left = { place: "p", url: "https://old", at: 1 }
    const done = finishRotation(
      { ...startRotation(exit, { ...next, publicKey: KEY }), abandoned: [left] },
      9,
    )
    expect(done).toMatchObject({ publicKey: KEY, relay: next.relay, abandoned: [left] })
    expect(done.retired ?? []).toEqual([])
  })

  it("has nothing to finish without a rotation", () => {
    expect(() => finishRotation(exit, 1)).toThrow(/no new key/)
    expect(() => failRotation(exit, "x")).toThrow(/no new key/)
  })
})

describe("the exits domain", () => {
  const { routes, exits } = EXITS_DOMAIN.tables

  it("reads what the shared functions write", () => {
    const hold = { reason: "leak", at: 7 }
    for (const value of [record, holdBot(record, hold)]) {
      expect(routes.valueSchema.parse(value)).toEqual(value)
    }
    const rotated = finishRotation(
      startRotation(exit, {
        publicKey: "3p7bfXt9wbTTW2HC7OQ1Nz+DQ8hbeGdNrfx+FG+IK08=",
        address: "10.64.1.3",
        relay: exit.relay,
        at: 7,
        failure: null,
      }),
      8,
    )
    const rotating = startRotation(rotated, { ...exit, at: 9, failure: "x" } as never)
    expect(exits.valueSchema.safeParse(rotating).success).toBe(false)
    for (const value of [exit, quarantineExit(exit, hold), rotated]) {
      expect(exits.valueSchema.parse(value)).toEqual(value)
    }
  })

  it.each([
    ["no route", { ...record, route: undefined }],
    ["no word on a hold", { ...record, hold: undefined }],
    ["an unknown route", { ...record, route: { kind: "vpn" } }],
    ["an exit without its id", { ...record, route: { kind: "exit" } }],
    ["a direct route with an exit", { ...record, route: { kind: "direct", exitId: "tokyo" } }],
    ["an exit that also releases one", { ...record, releasedFrom: "tokyo" }],
    ["an unknown field", { ...record, extra: true }],
  ])("refuses a route record with %s", (_what, value) => {
    expect(routes.valueSchema.safeParse(value).success).toBe(false)
  })

  const link = { botId: "a1", network: "dshx-1", slot: 1 }
  it.each([
    ["a private key", { ...exit, privateKey: KEY }],
    ["no word on a quarantine", { ...exit, quarantine: undefined }],
    ["a public key that is not one", { ...exit, publicKey: "p" }],
    ["an address that is not IPv4", { ...exit, address: "10.64.1" }],
    ["a port out of range", { ...exit, relay: { ...exit.relay, port: 70000 } }],
    ["slot 0", { ...exit, links: [{ ...link, slot: 0 }] }],
    ["slot 255", { ...exit, links: [{ ...link, slot: 255 }] }],
    ["a network that cannot be an interface", { ...exit, links: [{ ...link, network: "dshx 1" }] }],
  ])("refuses an exit with %s", (_what, value) => {
    expect(exits.valueSchema.safeParse(value).success).toBe(false)
  })
})
