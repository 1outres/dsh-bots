import { describe, expect, it } from "vitest"
import { EXITS_DOMAIN } from "../src/host/exits/domain"
import {
  type BotRouteRecord,
  chooseRoute,
  clearQuarantine,
  type ExitRecord,
  holdBot,
  quarantineExit,
  sameRoute,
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

describe("the exits domain", () => {
  const { routes, exits } = EXITS_DOMAIN.tables

  it("reads what the shared functions write", () => {
    const hold = { reason: "leak", at: 7 }
    for (const value of [record, holdBot(record, hold)]) {
      expect(routes.valueSchema.parse(value)).toEqual(value)
    }
    for (const value of [exit, quarantineExit(exit, hold)]) {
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
