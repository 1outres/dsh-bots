import { describe, expect, it } from "vitest"
import type { ExitsMetaRecord } from "../src/host/exits/domain"
import { hostTrafficRefusal } from "../src/host/exits/policy"
import { createExitStore } from "../src/host/exits/store"
import type { BotRouteRecord, ExitChange, ExitRecord } from "../src/shared/exits"
import { memoryTable } from "./channels-support"
import { writeQueue } from "./support/storage"

const KEY = "hSDwCYkwp1R0i33ctD73Wg2/Og0mOBr066SpjqqbTmo="
const TOKYO = { kind: "exit", exitId: "tokyo" } as const
const DIRECT = { kind: "direct" } as const
const exit: ExitRecord = {
  label: "Tokyo",
  publicKey: KEY,
  address: "10.64.1.2",
  relay: { address: "192.0.2.1", port: 51820, publicKey: KEY },
  links: [],
  quarantine: null,
  abandoned: [],
  createdAt: 1,
}

function setup() {
  const exits = memoryTable<ExitRecord>()
  const routes = memoryTable<BotRouteRecord>()
  const meta = memoryTable<ExitsMetaRecord>()
  let now = 10
  const open = () =>
    createExitStore({
      exits,
      exitRoutes: routes,
      exitsMeta: meta,
      queue: writeQueue(),
      now: () => now,
    })
  const store = open()
  const changes: ExitChange[] = []
  store.subscribe((change) => changes.push(change))
  return {
    store,
    open,
    exits,
    routes,
    meta,
    changes,
    tick: () => {
      now += 1
    },
  }
}

describe("the records of routes and exits", () => {
  it("moves the bots of an earlier version to the direct route once", async () => {
    const { store, open } = setup()
    await store.migrate(["a1", "b2"])
    expect(store.route("a1")).toEqual({
      route: DIRECT,
      releasedFrom: null,
      hold: null,
      revision: 1,
      updatedAt: 10,
    })
    await store.discard("a1")
    const later = open()
    await later.migrate(["a1", "b2", "c3"])
    expect(later.route("a1")).toBeUndefined()
    expect(later.route("c3")).toBeUndefined()
    expect(later.route("b2")?.route).toEqual(DIRECT)
  })

  it("finishes a migration that stopped half-way", async () => {
    const { store, routes, open } = setup()
    const put = routes.put
    routes.put = async (key, value) => {
      if (key === "b2") throw new Error("stopped")
      await put(key, value)
    }
    await expect(store.migrate(["a1", "b2"])).rejects.toThrow("stopped")
    routes.put = put
    const later = open()
    await later.migrate(["a1", "b2"])
    expect(later.route("b2")?.route).toEqual(DIRECT)
  })

  it("does not take a lost mark for a first start", async () => {
    const { store, meta, open } = setup()
    await store.migrate(["a1", "b2"])
    await store.discard("a1")
    meta.rows.clear()
    const later = open()
    await later.migrate(["a1", "b2"])
    expect(later.route("a1")).toBeUndefined()
  })

  it("gives a new bot the direct route, and does not replace a record", async () => {
    const { store } = setup()
    await store.addExit("tokyo", exit)
    await store.create("a1")
    expect(store.route("a1")?.route).toEqual(DIRECT)
    await store.choose("a1", TOKYO, null)
    await expect(store.create("a1")).rejects.toThrow(/already has a route/)
    expect(store.route("a1")?.route).toEqual(TOKYO)
  })

  it("counts every choice and keeps the exit the VM is released from", async () => {
    const { store, tick, changes } = setup()
    await store.addExit("tokyo", exit)
    changes.length = 0
    await store.create("a1")
    tick()
    await store.choose("a1", TOKYO, null)
    tick()
    expect(await store.choose("a1", DIRECT, "tokyo")).toMatchObject({
      releasedFrom: "tokyo",
      revision: 3,
      updatedAt: 12,
    })
    expect(changes).toEqual(Array(3).fill({ kind: "route", botId: "a1" }))
  })

  it("keeps a hold until the owner chooses again", async () => {
    const { store } = setup()
    await store.create("a1")
    await store.holdBot("a1", "another address")
    await store.holdBot("a1", "later")
    expect(store.route("a1")?.hold).toEqual({ reason: "another address", at: 10 })
    await store.choose("a1", DIRECT, null)
    expect(store.route("a1")?.hold).toBeNull()
    await expect(store.holdBot("zz", "x")).rejects.toThrow(/no route/)
  })

  it("adds, changes and removes exits, one change at a time", async () => {
    const { store, changes } = setup()
    await store.addExit("tokyo", exit)
    await expect(store.addExit("tokyo", exit)).rejects.toThrow(/exists/)
    await Promise.all(
      ["a1", "b2"].map((botId, at) =>
        store.changeExit("tokyo", (current) => ({
          ...current,
          links: [...current.links, { botId, network: `dshx-${at + 1}`, slot: at + 1 }],
        })),
      ),
    )
    expect(store.exits().get("tokyo")?.links).toHaveLength(2)
    await store.changeExit("tokyo", (current) => ({ ...current, links: [] }))
    await store.removeExit("tokyo")
    expect(store.exits().size).toBe(0)
    await expect(store.changeExit("tokyo", (current) => current)).rejects.toThrow(/no exit/)
    expect(changes.every((change) => change.kind === "exit" && change.exitId === "tokyo")).toBe(
      true,
    )
  })

  it("does not remove an exit a bot uses", async () => {
    const { store } = setup()
    await store.addExit("tokyo", exit)
    await store.create("a1")
    await store.choose("a1", TOKYO, null)
    await expect(store.removeExit("tokyo")).rejects.toThrow(/a1/)
    await store.choose("a1", DIRECT, "tokyo")
    await store.changeExit("tokyo", (current) => ({
      ...current,
      links: [{ botId: "a1", network: "dshx-1", slot: 1 }],
    }))
    await expect(store.removeExit("tokyo")).rejects.toThrow(/a1/)
  })

  it("does not choose an exit that does not exist", async () => {
    const { store } = setup()
    await store.create("a1")
    await expect(store.choose("a1", TOKYO, null)).rejects.toThrow(/no exit/)
  })

  it("forgets the routes of deleted bots", async () => {
    const { store } = setup()
    await store.migrate(["a1", "b2"])
    await store.purge((botId) => botId === "b2")
    expect(store.route("a1")).toBeUndefined()
    expect(store.route("b2")).toBeDefined()
  })
})

describe("traffic of the Host for a bot", () => {
  const record = (route: BotRouteRecord["route"]) =>
    ({ route, releasedFrom: null, hold: null, revision: 1, updatedAt: 1 }) as BotRouteRecord

  it("is allowed only on the direct route", () => {
    expect(hostTrafficRefusal(record(DIRECT))).toBeUndefined()
    expect(hostTrafficRefusal(record(TOKYO))).toContain("VPN")
    expect(hostTrafficRefusal(undefined)).toContain("no route")
  })
})
