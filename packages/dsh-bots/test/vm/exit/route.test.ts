import type { BotRouteRecord } from "@loutres/dsh-bot-core"
import { describe, expect, it } from "vitest"
import { botExitNic, EXIT_TAG } from "../../../src/vm/host/exit/nics"
import {
  decideRoute,
  type RouteReading,
  routeFactsOf,
  routeReadingOf,
} from "../../../src/vm/host/exit/route"
import { DIRECT_NIC, exitRecord, instance, linkOf } from "./support"

const stamp = { hold: null, revision: 1, updatedAt: 5 }
const recorded = (record: BotRouteRecord): RouteReading => ({ kind: "recorded", record })
const direct = (releasedFrom: string | null = null) =>
  recorded({ route: { kind: "direct" }, releasedFrom, ...stamp })
const through = (exitId: string) =>
  recorded({ route: { kind: "exit", exitId }, releasedFrom: null, ...stamp })
const MISSING: RouteReading = { kind: "missing" }
const UNREADABLE: RouteReading = { kind: "unreadable", reason: "bad json" }

const onDirect = routeFactsOf(instance())
const onTokyo = routeFactsOf(
  instance({ config: { [EXIT_TAG]: "tokyo" }, devices: { eth0: botExitNic("dshx-1") } }),
)
const context = {
  botId: "a1",
  exits: new Map([
    ["tokyo", exitRecord({ links: [linkOf("a1", 1), linkOf("b2", 3)] })],
    ["osaka", exitRecord({ links: [linkOf("a1", 2)] })],
    ["empty", exitRecord()],
  ]),
  exitNetworks: ["dshx-1", "dshx-2", "dshx-3"],
}
const kindOf = (...args: [RouteReading, Parameters<typeof decideRoute>[1]]) =>
  decideRoute(...args, context).kind

describe("what a bot's record and its VM say about its route", () => {
  it("keeps a VM that is where its record says", () => {
    expect(decideRoute(direct(), onDirect, context)).toEqual({
      kind: "keep",
      route: { kind: "direct" },
    })
    expect(decideRoute(through("tokyo"), onTokyo, context)).toEqual({
      kind: "keep",
      route: { kind: "exit", exitId: "tokyo" },
    })
  })

  it("moves a VM to the exit its record names", () => {
    expect(decideRoute(through("tokyo"), onDirect, context)).toEqual({
      kind: "switch",
      from: null,
      to: { kind: "exit", exitId: "tokyo" },
    })
    expect(kindOf(through("osaka"), onTokyo)).toBe("switch")
  })

  it("moves a VM back to the direct network only when the owner released that exit", () => {
    expect(decideRoute(direct("tokyo"), onTokyo, context)).toEqual({
      kind: "switch",
      from: "tokyo",
      to: { kind: "direct" },
    })
    expect(kindOf(direct(), onTokyo)).toBe("halt")
    expect(kindOf(direct("osaka"), onTokyo)).toBe("halt")
  })

  it("never takes a lost or broken record as the direct route", () => {
    for (const reading of [MISSING, UNREADABLE]) {
      expect(kindOf(reading, onTokyo)).toBe("halt")
      expect(kindOf(reading, onDirect)).toBe("refuse")
      expect(kindOf(reading, undefined)).toBe("refuse")
    }
  })

  it("halts a VM whose tag was lost while its NIC is still on an exit", () => {
    const untagged = routeFactsOf(instance({ devices: { eth0: botExitNic("dshx-1") } }))
    expect(kindOf(direct(), untagged)).toBe("halt")
    expect(kindOf(MISSING, untagged)).toBe("halt")
  })

  it("halts a tagged VM whose NIC is not on its exit", () => {
    const moved = routeFactsOf(instance({ config: { [EXIT_TAG]: "tokyo" } }))
    expect(kindOf(through("tokyo"), moved)).toBe("halt")
    const two = routeFactsOf(
      instance({
        config: { [EXIT_TAG]: "tokyo" },
        devices: { eth0: botExitNic("dshx-1"), eth1: DIRECT_NIC },
      }),
    )
    expect(kindOf(through("tokyo"), two)).toBe("halt")
  })

  it("halts when the record names an exit that does not exist", () => {
    expect(kindOf(through("paris"), onTokyo)).toBe("halt")
    expect(kindOf(through("paris"), undefined)).toBe("refuse")
  })

  it("halts a VM on the network of another bot of the same exit", () => {
    const beside = routeFactsOf(
      instance({ config: { [EXIT_TAG]: "tokyo" }, devices: { eth0: botExitNic("dshx-3") } }),
    )
    expect(kindOf(through("tokyo"), beside)).toBe("halt")
  })

  it("does not use an exit that has no network for the bot", () => {
    expect(kindOf(through("empty"), onTokyo)).toBe("halt")
    expect(kindOf(through("empty"), undefined)).toBe("refuse")
  })

  it("halts a bot that is on hold, whatever its route", () => {
    const hold = { reason: "another address", at: 7 }
    for (const reading of [through("tokyo"), direct()]) {
      if (reading.kind !== "recorded") throw new Error("no record")
      const held: RouteReading = { kind: "recorded", record: { ...reading.record, hold } }
      expect(decideRoute(held, onTokyo, context)).toEqual({
        kind: "halt",
        reason: "the bot is on hold: another address",
      })
      expect(kindOf(held, undefined)).toBe("refuse")
    }
  })

  it("creates a VM on the recorded route from the start", () => {
    expect(decideRoute(through("tokyo"), undefined, context)).toEqual({
      kind: "create",
      route: { kind: "exit", exitId: "tokyo" },
    })
  })
})

describe("reading the record", () => {
  it("tells a missing record from a broken one", () => {
    expect(routeReadingOf(() => undefined)).toEqual({ kind: "missing" })
    expect(
      routeReadingOf(() => {
        throw new Error("bad json")
      }),
    ).toEqual({ kind: "unreadable", reason: "bad json" })
    const record = { route: { kind: "direct" }, releasedFrom: null, ...stamp } as const
    expect(routeReadingOf(() => record)).toEqual({ kind: "recorded", record })
  })

  it("sees NICs that come from a profile", () => {
    const profiled = instance({ expanded_devices: { eth0: DIRECT_NIC, eth9: DIRECT_NIC } })
    expect(routeFactsOf(profiled).networks).toEqual(["dsh-bots", "dsh-bots"])
  })

  it("does not guess when Incus gives no expanded devices", () => {
    const { expanded_devices: _, ...bare } = instance()
    expect(() => routeFactsOf(bare)).toThrow(/expanded devices/)
  })
})
