import { describe, expect, it } from "vitest"
import type { BotEnvironmentPhones } from "../src/contract"
import { exitRecordSchema } from "../src/host/exits/domain"
import { createExitPhones } from "../src/host/exits/phones"
import type {
  BotRoute,
  BotRouteRecord,
  ExitChange,
  ExitPhone,
  ExitPhonePath,
  ExitRecord,
} from "../src/shared/exits"

const KEY = "hSDwCYkwp1R0i33ctD73Wg2/Og0mOBr066SpjqqbTmo="
const MAC = "3c:b0:ed:00:00:41"
const PHONE: ExitPhone = { phoneId: "p1", vlan: 41, mac: MAC }
const LINK = { phoneId: "p1", botId: "a1", network: "dshp-41", slot: 2, mac: MAC }
const exit: ExitRecord = {
  label: "Tokyo",
  publicKey: KEY,
  address: "10.64.1.2",
  relay: { address: "192.0.2.1", port: 51820, publicKey: KEY },
  links: [{ botId: "a1", network: "dshx-1", slot: 1 }],
  quarantine: null,
  abandoned: [],
  createdAt: 1,
}
const OPEN: ExitPhonePath = { kind: "open", address: "10.241.2.10", gateway: "10.241.2.1" }
const TOKYO: BotRoute = { kind: "exit", exitId: "tokyo" }
const recordOf = (route: BotRoute): BotRouteRecord => ({
  ...(route.kind === "exit"
    ? { route, releasedFrom: null }
    : { route, releasedFrom: null as string | null }),
  hold: null,
  revision: 1,
  updatedAt: 1,
})

function setup() {
  const routes = new Map<string, BotRouteRecord>()
  const exits = new Map<string, ExitRecord>([["tokyo", exit]])
  const calls: string[] = []
  const recordListeners = new Set<(change: ExitChange) => void>()
  const registrations = new Set<() => void>()
  const watchers = new Set<() => void>()
  const environment: { phones: BotEnvironmentPhones | undefined } = {
    phones: {
      path: (exitId, botId, phone) => {
        calls.push(`path ${exitId} ${botId} ${phone.phoneId}`)
        return OPEN
      },
      async check(exitId, botId, phone) {
        calls.push(`check ${exitId} ${botId} ${phone.phoneId}`)
      },
      async attach(exitId, botId, phone) {
        calls.push(`attach ${exitId} ${botId} ${phone.phoneId}`)
      },
      async detach(phoneId) {
        calls.push(`detach ${phoneId}`)
      },
    },
  }
  const phones = createExitPhones({
    records: {
      exits: () => exits,
      route: (botId) => routes.get(botId),
      subscribe(listener) {
        recordListeners.add(listener)
        return () => recordListeners.delete(listener)
      },
    },
    exits: () =>
      environment.phones === undefined
        ? undefined
        : {
            phones: environment.phones,
            subscribe(listener) {
              watchers.add(listener)
              return () => watchers.delete(listener)
            },
          },
    onEnvironment(listener) {
      registrations.add(listener)
      return () => registrations.delete(listener)
    },
  })
  return {
    phones,
    routes,
    exits,
    calls,
    environment,
    recordListeners,
    registrations,
    watchers,
  }
}
const signal = () => new AbortController().signal

describe("the way a bot's phone reaches the network", () => {
  it("is the owner's own line for a bot on the direct route, and asks nothing of the VM host", async () => {
    const s = setup()
    s.routes.set("a1", recordOf({ kind: "direct" }))
    expect(s.phones.path("a1", PHONE)).toEqual({ kind: "direct" })
    await s.phones.check("a1", PHONE, signal())
    await s.phones.attach("a1", PHONE, signal())
    await s.phones.detach("p1")
    expect(s.calls).toEqual([])
  })

  it("is closed for a bot whose route is not known", async () => {
    const s = setup()
    expect(s.phones.path("a1", PHONE)).toEqual({
      kind: "closed",
      reason: expect.stringContaining("no route"),
    })
    await expect(s.phones.check("a1", PHONE, signal())).rejects.toThrow(/no route/)
    await expect(s.phones.attach("a1", PHONE, signal())).rejects.toThrow(/no route/)
    expect(s.calls).toEqual([])
  })

  it("is the gateway of the bot's exit", async () => {
    const s = setup()
    s.routes.set("a1", recordOf(TOKYO))
    expect(s.phones.path("a1", PHONE)).toEqual(OPEN)
    await s.phones.check("a1", PHONE, signal())
    await s.phones.attach("a1", PHONE, signal())
    expect(s.calls).toEqual(["path tokyo a1 p1", "check tokyo a1 p1", "attach tokyo a1 p1"])
  })

  it("is closed while the bot is on hold, or its VM host is not there", async () => {
    const s = setup()
    s.routes.set("a1", { ...recordOf(TOKYO), hold: { reason: "another address", at: 1 } })
    expect(s.phones.path("a1", PHONE)).toMatchObject({
      kind: "closed",
      reason: expect.stringContaining("another address"),
    })
    await expect(s.phones.attach("a1", PHONE, signal())).rejects.toThrow(/on hold/)
    s.routes.set("a1", recordOf(TOKYO))
    s.environment.phones = undefined
    expect(s.phones.path("a1", PHONE)).toMatchObject({ kind: "closed" })
    await expect(s.phones.attach("a1", PHONE, signal())).rejects.toThrow(/environment/)
    expect(s.calls).toEqual([])
  })

  it("is taken from the gateway only when an exit still has it", async () => {
    const s = setup()
    await s.phones.detach("p1")
    expect(s.calls).toEqual([])
    s.exits.set("tokyo", { ...exit, phones: [LINK] })
    expect(s.phones.attached("p1")).toBe(true)
    await s.phones.detach("p1")
    expect(s.calls).toEqual(["detach p1"])
  })

  it("tells of new routes, exits that change and another VM host, until it is unsubscribed", () => {
    const s = setup()
    let told = 0
    const off = s.phones.subscribe(() => {
      told += 1
    })
    for (const listener of s.recordListeners) listener({ kind: "route", botId: "a1" })
    for (const listener of s.watchers) listener()
    expect(told).toBe(2)
    for (const listener of s.registrations) listener()
    expect(told).toBe(3)
    expect(s.watchers.size).toBe(1)
    off()
    expect([s.watchers.size, s.recordListeners.size, s.registrations.size]).toEqual([0, 0, 0])
  })
})

describe("the record of a phone on an exit", () => {
  it("is stored with the exit, and an earlier record without phones stays readable", () => {
    expect(exitRecordSchema.parse(exit)).toEqual(exit)
    expect(exitRecordSchema.parse({ ...exit, phones: [LINK] })).toEqual({ ...exit, phones: [LINK] })
  })

  it.each([
    ["no MAC", { ...LINK, mac: "" }],
    ["a MAC in capitals", { ...LINK, mac: MAC.toUpperCase() }],
    ["slot 0", { ...LINK, slot: 0 }],
    ["a network that cannot be an interface", { ...LINK, network: "dshp 41" }],
  ])("is refused with %s", (_what, link) => {
    expect(exitRecordSchema.safeParse({ ...exit, phones: [link] }).success).toBe(false)
  })
})
