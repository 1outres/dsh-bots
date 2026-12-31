import { describe, expect, it } from "vitest"
import type { BotEnvironmentExits } from "../src/contract"
import type { ExitsMetaRecord } from "../src/host/exits/domain"
import { createExitsPanel } from "../src/host/exits/panel"
import { createExitStore } from "../src/host/exits/store"
import type { BotRouteRecord, ExitRecord, ExitStateView, ExitSupport } from "../src/shared/exits"
import { memoryTable } from "./channels-support"
import { writeQueue } from "./support/storage"

const KEY = "hSDwCYkwp1R0i33ctD73Wg2/Og0mOBr066SpjqqbTmo="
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
const READY: ExitSupport = {
  kind: "ready",
  networks: { total: 3, free: 2 },
  unconfirmed: [],
  image: "ready",
  botsPerExit: 2,
}

async function setup(options: { support?: ExitSupport; without?: true } = {}) {
  const store = createExitStore({
    exits: memoryTable<ExitRecord>(),
    exitRoutes: memoryTable<BotRouteRecord>(),
    exitsMeta: memoryTable<ExitsMetaRecord>(),
    queue: writeQueue(),
    now: () => 10,
  })
  await store.migrate(["a1", "b2"])
  await store.addExit("tokyo", exit)
  const calls: string[] = []
  const watchers = new Set<() => void>()
  const registrations = new Set<() => void>()
  let registered = options.without !== true
  const held = new Map<string, string>()
  const states = new Map<string, ExitStateView>()
  const exits: BotEnvironmentExits = {
    support: () => options.support ?? READY,
    state: (exitId) => states.get(exitId) ?? { kind: "absent" },
    setupCommand: (exitId) => `acl ${exitId}`,
    async add(request) {
      calls.push(`add ${request.label}`)
    },
    async replaceKey(exitId) {
      calls.push(`replace ${exitId}`)
    },
    async remove(exitId) {
      calls.push(`remove ${exitId}`)
    },
    async clear(exitId) {
      calls.push(`clear ${exitId}`)
    },
    async retryKey(exitId) {
      calls.push(`retry ${exitId}`)
    },
    async cancelKey(exitId) {
      calls.push(`cancel ${exitId}`)
    },
    async forgetRetired(exitId, publicKey) {
      calls.push(`retired ${exitId} ${publicKey}`)
    },
    async rebuildGateway(exitId) {
      calls.push(`rebuild ${exitId}`)
    },
    async forgetAbandoned(exitId) {
      calls.push(`forget ${exitId}`)
    },
    phones: {
      path: () => ({ kind: "closed", reason: "not here" }),
      check: async () => {},
      attach: async () => {},
      detach: async () => {},
    },
    async check() {
      calls.push("check")
    },
    async heldExit(botId) {
      return held.get(botId) ?? null
    },
    subscribe(listener) {
      watchers.add(listener)
      return () => watchers.delete(listener)
    },
  }
  const panel = createExitsPanel({
    store,
    exits: () => (registered ? exits : undefined),
    onBots: () => () => {},
    onEnvironment(listener) {
      registrations.add(listener)
      return () => registrations.delete(listener)
    },
    bots: () => [
      { id: "a1", name: "Ada" },
      { id: "b2", name: "Bea" },
    ],
    reroute: (botId) => calls.push(`reroute ${botId}`),
  })
  const register = () => {
    registered = true
    for (const listener of registrations) listener()
  }
  return { store, panel, calls, held, states, watchers, register }
}

describe("the exits panel", () => {
  it("shows exits, their state and every bot's route, and no secret", async () => {
    const { panel, states } = await setup()
    states.set("tokyo", { kind: "up", address: "198.51.100.7", at: 5 })
    expect(panel.view()).toEqual({
      support: READY,
      exits: [
        {
          id: "tokyo",
          label: "Tokyo",
          publicKey: KEY,
          relay: "192.0.2.1:51820",
          state: { kind: "up", address: "198.51.100.7", at: 5 },
          setupCommand: "acl tokyo",
          abandoned: [],
          keyChange: null,
          retired: [],
          phones: [],
        },
      ],
      routes: [
        { botId: "a1", name: "Ada", route: { kind: "direct" }, hold: null },
        { botId: "b2", name: "Bea", route: { kind: "direct" }, hold: null },
      ],
    })
  })

  it("follows the exits of an environment that comes later", async () => {
    const { panel, watchers, register } = await setup({ without: true })
    let changes = 0
    const off = panel.subscribe(() => {
      changes += 1
    })
    register()
    expect(changes).toBe(1)
    for (const watcher of watchers) watcher()
    expect(changes).toBe(2)
    off()
    expect(watchers.size).toBe(0)
  })

  it("shows a bot without a record as one without a route", async () => {
    const { store, panel } = await setup()
    await store.discard("a1")
    expect(panel.view().routes[0]).toEqual({ botId: "a1", name: "Ada", route: null, hold: null })
  })

  it("stores a route and then moves the bot", async () => {
    const { store, panel, calls, held } = await setup()
    await panel.setRoute("a1", { kind: "exit", exitId: "tokyo" })
    expect(store.route("a1")?.route).toEqual({ kind: "exit", exitId: "tokyo" })
    held.set("a1", "tokyo")
    await panel.setRoute("a1", { kind: "direct" })
    expect(store.route("a1")).toMatchObject({ route: { kind: "direct" }, releasedFrom: "tokyo" })
    expect(calls).toEqual(["reroute a1", "reroute a1"])
  })

  it("does not store a route it cannot check against the VM", async () => {
    const { store, panel, calls } = await setup({ without: true })
    await expect(panel.setRoute("a1", { kind: "direct" })).rejects.toThrow(/no bot environment/)
    expect(store.route("a1")?.revision).toBe(1)
    expect(calls).toEqual([])
  })

  it.each([
    ["a VM host that cannot have exits", { support: { kind: "unsupported" } as const }],
    ["a VM host that does not answer", { support: { kind: "unavailable", reason: "x" } as const }],
  ])("refuses an exit on %s, but not the direct route", async (_what, options) => {
    const { panel, store } = await setup(options)
    await expect(panel.setRoute("a1", { kind: "exit", exitId: "tokyo" })).rejects.toThrow()
    await panel.setRoute("a1", { kind: "direct" })
    expect(store.route("a1")?.revision).toBe(2)
  })

  it("shows a key that is being checked or failed, and the keys to remove at Mullvad", async () => {
    const { store, panel } = await setup()
    const rotation = {
      publicKey: "NEXT",
      address: "10.64.1.3",
      relay: { address: "192.0.2.9", port: 51820, publicKey: KEY },
      at: 4,
    }
    await store.changeExit("tokyo", (record) => ({
      ...record,
      rotation: { ...rotation, failure: null },
      retired: [{ publicKey: "OLD", at: 3 }],
    }))
    expect(panel.view().exits[0]).toMatchObject({
      keyChange: { state: "checking", publicKey: "NEXT", relay: "192.0.2.9:51820" },
      retired: [{ publicKey: "OLD", at: 3 }],
    })
    await store.changeExit("tokyo", (record) => ({
      ...record,
      rotation: { ...rotation, failure: "no handshake" },
    }))
    expect(panel.view().exits[0]?.keyChange).toMatchObject({
      state: "failed",
      reason: "no handshake",
    })
  })

  it("refuses an exit that has no room or no network left, before the VM is touched", async () => {
    const full = await setup()
    const linkOf = (botId: string, slot: number) => ({ botId, network: `dshx-${slot}`, slot })
    await full.store.changeExit("tokyo", (record) => ({
      ...record,
      links: [linkOf("x1", 1), linkOf("x2", 2)],
    }))
    await expect(full.panel.setRoute("a1", { kind: "exit", exitId: "tokyo" })).rejects.toThrow(
      /at most 2 bots/,
    )
    await full.store.changeExit("tokyo", (record) => ({
      ...record,
      links: [linkOf("x1", 1)],
      phones: [{ ...linkOf("x1", 2), phoneId: "p1", mac: "3c:b0:ed:00:00:41" }],
    }))
    expect(full.panel.view().exits[0]?.phones).toEqual(["p1"])
    await expect(full.panel.setRoute("a1", { kind: "exit", exitId: "tokyo" })).rejects.toThrow(
      /at most 2 bots/,
    )
    const dry = await setup({
      support: { ...READY, networks: { total: 3, free: 0 } } as ExitSupport,
    })
    await expect(dry.panel.setRoute("a1", { kind: "exit", exitId: "tokyo" })).rejects.toThrow(
      /no free network/,
    )
    expect(dry.store.route("a1")?.revision).toBe(1)
    expect(dry.calls).toEqual([])
    await dry.store.changeExit("tokyo", (record) => ({ ...record, links: [linkOf("a1", 1)] }))
    await dry.panel.setRoute("a1", { kind: "exit", exitId: "tokyo" })
    expect(dry.calls).toEqual(["reroute a1"])
  })

  it("refuses a quarantined exit, an unknown bot and a route it cannot read", async () => {
    const { panel, states } = await setup()
    states.set("tokyo", { kind: "quarantined", reason: "leak" })
    await expect(panel.setRoute("a1", { kind: "exit", exitId: "tokyo" })).rejects.toThrow(/leak/)
    await expect(panel.setRoute("zz", { kind: "direct" })).rejects.toThrow(/does not exist/)
    for (const route of [
      null,
      "direct",
      { kind: "vpn" },
      { kind: "exit" },
      { kind: "exit", exitId: 5 },
    ]) {
      await expect(panel.setRoute("a1", route)).rejects.toThrow(/route/)
    }
  })

  it("hands the work on exits to the environment, and checks what it is given", async () => {
    const { panel, calls } = await setup()
    await panel.add({ label: "Osaka", config: "[Interface]" })
    await panel.replaceKey("tokyo", "[Interface]")
    await panel.clear("tokyo")
    await panel.forgetAbandoned("tokyo")
    await panel.retryKey("tokyo")
    await panel.cancelKey("tokyo")
    await panel.forgetRetired("tokyo", KEY)
    await panel.rebuildGateway("tokyo")
    await panel.check()
    await panel.remove("tokyo")
    expect(calls).toEqual([
      "add Osaka",
      "replace tokyo",
      "clear tokyo",
      "forget tokyo",
      "retry tokyo",
      "cancel tokyo",
      `retired tokyo ${KEY}`,
      "rebuild tokyo",
      "check",
      "remove tokyo",
    ])
    for (const request of [null, {}, { label: "x" }, { label: 1, config: "x" }]) {
      await expect(panel.add(request)).rejects.toThrow(/exit/)
    }
    await expect(panel.replaceKey("tokyo", "x".repeat(20_000))).rejects.toThrow(/too long/)
  })
})
