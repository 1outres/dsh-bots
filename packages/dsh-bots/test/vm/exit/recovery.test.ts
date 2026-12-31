import { describe, expect, it } from "vitest"
import { botExitNic } from "../../../src/vm/host/exit/nics"
import { live, OTHER_KEY, OTHER_TEXT, publicOf, withBot, withExit } from "./support-manager"

type World = Awaited<ReturnType<typeof withBot>>
const GATEWAY = "dsh-exit-vpn-1"
const upAgain = async (s: World, manager = s.manager) => {
  await manager.check()
  expect(manager.state("vpn-1")).toMatchObject({ kind: "up" })
  expect(s.gatewayOf("vpn-1").status()).toMatchObject({ state: "open" })
  expect(s.exits.get("vpn-1")?.quarantine).toBeNull()
}
const rebooted = (s: World) => s.gatewayOf("vpn-1").set({ state: "locked", rules: "lock" })
const stopped = (s: World) => {
  s.incus.add({ ...s.incus.required(GATEWAY), status: "Stopped" })
  rebooted(s)
}

describe("what comes back on its own", () => {
  it.each<[string, (s: World) => void]>([
    ["the gateway restarted", rebooted],
    ["the gateway's VM stopped", stopped],
    [
      "the gateway's VM was deleted",
      (s) => {
        s.incus.instances.delete(GATEWAY)
        rebooted(s)
      },
    ],
    [
      "the VM host restarted, with the bots",
      (s) => {
        stopped(s)
        s.incus.add({ ...s.incus.required("dsh-bot-a1"), status: "Stopped" })
      },
    ],
  ])("is the exit after %s, with or without a restart of DSH", async (_what, breaks) => {
    const s = await withBot()
    breaks(s)
    await upAgain(s)
    breaks(s)
    await upAgain(s, s.open())
  })

  it("is the exit after the VM host was away", async () => {
    const s = await withBot()
    s.away(true)
    await s.manager.check()
    expect(s.manager.state("vpn-1")).toMatchObject({ kind: "down" })
    s.away(false)
    await upAgain(s)
  })

  it("is the exit after its key could not be delivered once", async () => {
    const s = await withBot()
    s.gatewayOf("vpn-1").answers.fails.add("apply")
    rebooted(s)
    await s.manager.check()
    expect(s.manager.state("vpn-1")).toMatchObject({ kind: "down" })
    expect(s.gatewayOf("vpn-1").status().state).toBe("locked")
    s.gatewayOf("vpn-1").answers.fails.clear()
    await upAgain(s)
  })
})

describe("a gateway that takes long to start", () => {
  const STOP = `stop ${GATEWAY}`
  const starting = async (bootMs: number) => {
    const s = await withBot()
    s.slowBoot("vpn-1", bootMs)
    stopped(s)
    s.incus.log.length = 0
    return s
  }
  const checkEvery = async (s: World, intervalMs: number, done: () => boolean) => {
    for (let round = 0; round < 400; round++) {
      await s.manager.check()
      if (done()) return
      s.clock.now += intervalMs
    }
  }
  const isUp = (s: World) => () => s.manager.state("vpn-1").kind === "up"
  const wasStopped = (s: World) => () => s.incus.log.includes(STOP)

  it.each([
    [40, 60],
    [213, 5],
    [213, 30],
    [213, 60],
    [300, 5],
    [300, 60],
  ])("comes up after %i s without a stop, checked every %i s", async (boot, interval) => {
    const s = await starting(boot * 1000)
    await checkEvery(s, interval * 1000, isUp(s))
    expect(s.manager.state("vpn-1")).toMatchObject({ kind: "up" })
    expect(s.incus.log.filter((line) => line.startsWith("st"))).toEqual([`start ${GATEWAY}`])
  })

  it("is stopped and started again when it never answers", async () => {
    const s = await starting(Number.POSITIVE_INFINITY)
    const began = s.clock.now
    await checkEvery(s, 5_000, wasStopped(s))
    expect(s.clock.now - began).toBeGreaterThanOrEqual(300_000)
    expect(s.incus.log).toContain(STOP)
    s.slowBoot("vpn-1", 0)
    await checkEvery(s, 5_000, isUp(s))
    expect(s.manager.state("vpn-1")).toMatchObject({ kind: "up" })
  })

  it("gets more time when it has more NICs", async () => {
    const timeTo = async (more: readonly string[]) => {
      const s = await starting(Number.POSITIVE_INFINITY)
      for (const botId of more) {
        s.uses(botId)
        s.bot(botId)
        await s.manager.reserve("vpn-1", botId, live())
      }
      const began = s.clock.now
      await checkEvery(s, 1_000, wasStopped(s))
      expect(s.incus.log).toContain(STOP)
      return s.clock.now - began
    }
    expect(await timeTo(["b2", "c3"])).toBeGreaterThan(await timeTo([]))
  })

  it("is stopped at once when it answered before and cannot be locked now", async () => {
    const s = await starting(40_000)
    await upAgain(s)
    s.gatewayOf("vpn-1").answers.reachable = false
    s.incus.project["user.dsh-bots.exit-rules"] = ""
    await s.manager.check()
    expect(s.incus.log).toContain(STOP)
  })

  it("is stopped when it answers while it starts but does not lock", async () => {
    const s = await starting(213_000)
    await s.manager.check()
    s.clock.now += 60_000
    s.gatewayOf("vpn-1").answers.fails.add("lock")
    s.incus.project["user.dsh-bots.exit-rules"] = ""
    await s.manager.check()
    expect(s.incus.log).toContain(STOP)
  })

  it("is stopped by a DSH that did not start it", async () => {
    const s = await starting(213_000)
    await s.manager.check()
    expect(s.incus.log).not.toContain(STOP)
    await s.open().check()
    expect(s.incus.log).toContain(STOP)
  })

  it("is left alone, with its NICs, while it must stay closed", async () => {
    const s = await starting(213_000)
    s.uses("b2")
    s.bot("b2")
    await s.manager.reserve("vpn-1", "b2", live())
    s.bot("b2", "dshx-2")
    await s.manager.check()
    s.incus.project["user.dsh-bots.exit-rules"] = ""
    s.routes.delete("b2")
    s.bot("b2")
    const nics = Object.keys(s.incus.required(GATEWAY).devices)
    s.incus.log.length = 0
    await s.manager.check()
    expect(s.incus.log).toEqual([])
    expect(Object.keys(s.incus.required(GATEWAY).devices)).toEqual(nics)
    s.clock.now += 60_000
    await s.manager.check()
    expect(s.gatewayOf("vpn-1").calls).toContain("lock")
    expect(Object.keys(s.incus.required(GATEWAY).devices)).toEqual(["root", "wan", "lan1"])
    expect(s.incus.log).not.toContain(STOP)
  })

  it("does not make a new key fail", async () => {
    const s = await starting(213_000)
    await s.manager.replaceKey("vpn-1", OTHER_TEXT)
    await checkEvery(s, 60_000, isUp(s))
    expect(s.logs.join("\n")).toContain("still starting")
    expect(s.logs.join("\n")).not.toContain("does not work")
    expect(s.exits.get("vpn-1")).toMatchObject({ publicKey: publicOf(OTHER_KEY) })
    expect(s.incus.log).not.toContain(STOP)
  })
})

describe("making the gateway again", () => {
  it("deletes the VM and opens a new one with the same key and address", async () => {
    const s = await withBot()
    s.incus.log.length = 0
    await s.manager.rebuildGateway("vpn-1")
    rebooted(s)
    await upAgain(s)
    expect(s.incus.log.filter((line) => line.includes(GATEWAY)).slice(0, 2)).toEqual([
      `destroy ${GATEWAY}`,
      `create ${GATEWAY}`,
    ])
    expect(s.exits.get("vpn-1")?.links).toHaveLength(1)
  })

  it("keeps the gateway that works while there is no image for a new one", async () => {
    const s = await withBot()
    s.image.state = "missing"
    s.incus.log.length = 0
    await expect(s.manager.rebuildGateway("vpn-1")).rejects.toThrow(/no image for the exits/)
    expect(s.incus.log).toEqual([])
    expect(s.gatewayOf("vpn-1").status()).toMatchObject({ state: "open" })
    expect(s.manager.state("vpn-1")).toMatchObject({ kind: "up" })
  })

  it("does not take an exit out of quarantine", async () => {
    const s = await withBot()
    s.gatewayOf("vpn-1").set({ state: "broken", rules: "?", reason: "half open" })
    await s.manager.check()
    await s.manager.rebuildGateway("vpn-1")
    await s.manager.check()
    expect(s.incus.instances.has(GATEWAY)).toBe(false)
    expect(s.manager.state("vpn-1")).toMatchObject({ kind: "quarantined" })
  })
})

describe("bots that leave an exit that is kept closed", () => {
  const crowded = async () => {
    const s = await withBot()
    await s.manager.add({ label: "Osaka", config: OTHER_TEXT })
    s.uses("b2")
    s.bot("b2")
    await s.manager.reserve("vpn-1", "b2", live())
    await s.manager.open("vpn-1", live())
    s.bot("a1", "dshx-1")
    s.bot("b2", "dshx-2")
    const move = async (botId: string) => {
      s.uses(botId, "vpn-2")
      await s.manager.reserve("vpn-2", botId, live())
      const link = s.exits.get("vpn-2")?.links.find((item) => item.botId === botId)
      if (link === undefined) throw new Error("no link")
      s.bot(botId, link.network, "vpn-2")
      await s.manager.open("vpn-2", live())
      await s.manager.tidy()
      await s.manager.check()
    }
    const insideNics = () =>
      Object.keys(s.incus.required(GATEWAY).devices).filter((name) => name.startsWith("lan"))
    return { ...s, move, insideNics }
  }
  const held = async () => {
    const s = await crowded()
    s.gatewayOf("vpn-1").set({ state: "broken", rules: "?", reason: "half open" })
    await s.manager.check()
    expect(s.manager.state("vpn-1")).toMatchObject({ kind: "quarantined" })
    return s
  }
  type Held = Awaited<ReturnType<typeof held>>

  it.each<[string, (s: Held) => void]>([
    ["is locked", () => {}],
    ["is stopped", stopped],
    [
      "cannot change its NICs while it runs",
      (s) => {
        const update = s.incus.client.update.bind(s.incus.client)
        s.incus.client.update = async (name, change) => {
          if (name === GATEWAY && s.incus.required(name).status === "Running") {
            throw new Error("the device is busy")
          }
          await update(name, change)
        }
      },
    ],
  ])("move one after the other while its gateway %s", async (_what, prepare) => {
    const s = await held()
    prepare(s)
    await s.move("a1")
    expect(s.insideNics()).toEqual(["lan2"])
    expect(s.gatewayOf("vpn-1").status().state).toBe("locked")
    expect(s.manager.state("vpn-1")).toMatchObject({ kind: "quarantined" })
    await s.move("b2")
    expect(s.exits.get("vpn-1")?.links).toEqual([])
    expect(s.exits.get("vpn-2")?.links.map((link) => link.botId)).toEqual(["a1", "b2"])
    expect(s.manager.state("vpn-2")).toMatchObject({ kind: "up" })
    expect(s.incus.instances.has(GATEWAY)).toBe(false)
    expect(s.exits.get("vpn-1")?.quarantine).not.toBeNull()
  })

  it.each<[string, (s: Held) => Promise<unknown>]>([
    [
      "the rules of a network are not confirmed any more",
      async (s) => {
        s.incus.project["user.dsh-bots.exit-rules"] = "dshx-1,dshx-3"
      },
    ],
    [
      "a gateway was left on another VM host",
      (s) =>
        s.records.changeExit("vpn-1", (record) => ({
          ...record,
          abandoned: [{ place: "there", url: "https://old", at: 1 }],
        })),
    ],
  ])("move one after the other while %s", async (_what, close) => {
    const s = await crowded()
    await close(s)
    await s.manager.check()
    expect(s.manager.state("vpn-1")).toMatchObject({ kind: "down" })
    await s.move("a1")
    expect(s.insideNics()).toEqual(["lan2"])
    expect(s.gatewayOf("vpn-1").status().state).toBe("locked")
    expect(s.manager.state("vpn-1")).toMatchObject({ kind: "down" })
    await s.move("b2")
    expect(s.exits.get("vpn-1")?.links).toEqual([])
    expect(s.exits.get("vpn-2")?.links.map((link) => link.botId)).toEqual(["a1", "b2"])
    expect(s.manager.state("vpn-2")).toMatchObject({ kind: "up" })
    expect(s.incus.instances.has(GATEWAY)).toBe(false)
  })

  it("free their network also when the other bot of the exit has no VM", async () => {
    const s = await crowded()
    s.incus.instances.delete("dsh-bot-b2")
    await s.move("a1")
    expect(s.insideNics()).toEqual(["lan2"])
    expect(s.gatewayOf("vpn-1").status().state).toBe("locked")
    s.uses("c3", "vpn-2")
    await s.manager.reserve("vpn-2", "c3", live())
    expect(s.exits.get("vpn-2")?.links.at(-1)).toMatchObject({ botId: "c3", network: "dshx-1" })
  })

  it("leave no gateway open that opened itself while its NICs changed", async () => {
    const s = await held()
    const update = s.incus.client.update.bind(s.incus.client)
    s.incus.client.update = async (name, change) => {
      await update(name, change)
      if (name === GATEWAY) {
        s.gatewayOf("vpn-1").set({ state: "broken", rules: "?", reason: "half open" })
      }
    }
    await s.move("a1")
    expect(s.gatewayOf("vpn-1").status().state).toBe("locked")
  })

  it("do not touch the NICs of the gateway while nobody left", async () => {
    const s = await held()
    s.incus.log.length = 0
    await s.manager.check()
    expect(s.incus.log.filter((line) => line.includes(GATEWAY))).toEqual([])
    expect(s.insideNics()).toEqual(["lan1", "lan2"])
  })
})

describe("the image of the gateways", () => {
  it("is fetched before a gateway is made, and only then", async () => {
    const s = await withExit()
    s.image.state = "downloadable"
    await s.manager.check()
    expect(s.manager.support()).toMatchObject({ image: "downloadable" })
    expect(s.image.asked).toBe(0)
    s.uses("a1")
    s.bot("a1")
    await s.manager.reserve("vpn-1", "a1", live())
    await s.manager.open("vpn-1", live())
    await s.manager.check()
    expect(s.image.asked).toBe(1)
    expect(s.manager.support()).toMatchObject({ image: "ready" })
  })

  it("is named as the problem when there is none", async () => {
    const s = await withExit()
    s.image.state = "missing"
    s.uses("a1")
    s.bot("a1")
    await s.manager.reserve("vpn-1", "a1", live())
    await expect(s.manager.open("vpn-1", live())).rejects.toThrow(/no image for the exits/)
    expect(s.incus.instances.has(GATEWAY)).toBe(false)
  })
})

describe("an exit that takes long to get ready", () => {
  const settled = () => new Promise((resolve) => setTimeout(resolve, 20))
  const withSlowSecond = async () => {
    const s = await withBot()
    await s.manager.add({ label: "Osaka", config: OTHER_TEXT })
    s.uses("b2", "vpn-2")
    s.bot("b2")
    await s.manager.reserve("vpn-2", "b2", live())
    await s.manager.check()
    s.incus.instances.delete("dsh-exit-vpn-2")
    s.gatewayOf("vpn-2").set({ state: "locked", rules: "lock" })
    let arrive: () => void = () => {}
    s.image.wait = new Promise((resolve) => {
      arrive = resolve
    })
    s.usable.length = 0
    await s.manager.watch()
    await settled()
    return { ...s, arrive: () => arrive() }
  }
  it("does not stop the checks of the others", async () => {
    const s = await withSlowSecond()
    expect(s.manager.state("vpn-2")).toEqual({ kind: "checking" })
    s.gatewayOf("vpn-1").set({ state: "broken", rules: "?", reason: "half open" })
    await s.manager.watch()
    await settled()
    expect(s.manager.state("vpn-1")).toMatchObject({ kind: "quarantined" })
    s.uses("c3")
    await s.manager.tidy()
    expect(s.manager.support()).toMatchObject({ kind: "ready" })
    s.arrive()
    await s.manager.check()
    expect(s.manager.state("vpn-2")).toMatchObject({ kind: "up" })
  })

  it("is asked for once, however often the exits are looked at", async () => {
    const s = await withSlowSecond()
    const asked = s.image.asked
    for (let tick = 0; tick < 3; tick++) await s.manager.watch()
    await settled()
    expect(s.image.asked).toBe(asked)
    s.arrive()
    await s.manager.check()
  })

  it("tells its bots at once that they cannot use it", async () => {
    const s = await withSlowSecond()
    expect(s.usable).toEqual(["vpn-2"])
    s.arrive()
    await s.manager.check()
    expect(s.usable).toEqual(["vpn-2", "vpn-2"])
  })

  it("can still be left for another VM host", async () => {
    const s = await withSlowSecond()
    await s.manager.leave({ place: "here", url: "https://old" })
    expect(s.exits.get("vpn-2")?.abandoned).toEqual([])
    s.arrive()
  })

  it("is not looked at twice at a time", async () => {
    const s = await withBot()
    let go: () => void = () => {}
    const gate = new Promise<void>((resolve) => {
      go = resolve
    })
    const gateway = s.gatewayOf("vpn-1")
    gateway.onCall("probe-exit", () => gate)
    for (let tick = 0; tick < 3; tick++) {
      await s.manager.watch()
      await settled()
    }
    gateway.onCall("probe-exit", async () => {})
    const probes = () => gateway.calls.filter((call) => call === "probe-exit").length
    const before = probes()
    go()
    await settled()
    expect(probes()).toBe(before)
  })
})

describe("the networks an exit may use", () => {
  it("are only those whose rules the administrator confirmed", async () => {
    const s = await withExit()
    s.incus.project["user.dsh-bots.exit-rules"] = "dshx-2"
    await s.manager.check()
    expect(s.manager.support()).toMatchObject({
      networks: { total: 3, free: 1 },
      unconfirmed: ["dshx-1", "dshx-3", "dshp-41", "dshp-42"],
    })
    s.uses("a1")
    await s.manager.reserve("vpn-1", "a1", live())
    expect(s.exits.get("vpn-1")?.links).toEqual([{ botId: "a1", network: "dshx-2", slot: 1 }])
    s.uses("b2")
    await expect(s.manager.reserve("vpn-1", "b2", live())).rejects.toThrow(/no free network/)
    s.bot("a1", "dshx-2")
    expect(botExitNic("dshx-2")).toEqual(s.incus.required("dsh-bot-a1").devices.eth0)
  })
})
