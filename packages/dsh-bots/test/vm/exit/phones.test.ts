import { describe, expect, it } from "vitest"
import { CONFIG_BOT_ID, CONFIG_OWNER } from "../../../src/vm/host/backend/tags"
import { linkOf } from "./support"
import { live, OTHER_TEXT, withBot } from "./support-manager"

const MAC = "3c:b0:ed:00:00:41"
const PHONE = { phoneId: "p1", vlan: 41, mac: MAC }
const VM = "dsh-exit-vpn-1"

type Setup = Awaited<ReturnType<typeof withBot>>

const insideNics = (s: Setup, exitId = "vpn-1") =>
  Object.fromEntries(
    Object.entries(s.incus.instances.get(`dsh-exit-${exitId}`)?.devices ?? {})
      .filter(([name]) => name.startsWith("lan"))
      .map(([name, nic]) => [name, nic.network]),
  )
const linksIn = (s: Setup, exitId = "vpn-1") => {
  const status = s.gatewayOf(exitId).status()
  return status.state === "open" ? status.links.map((link) => link.botMac) : status.state
}
const attach = (s: Setup, exitId = "vpn-1", botId = "a1", phone = PHONE) =>
  s.manager.phones.attach(exitId, botId, phone, live())
const pathOf = (s: Setup, exitId = "vpn-1", botId = "a1", phone = PHONE) =>
  s.manager.phones.path(exitId, botId, phone)

async function onIt() {
  const s = await withBot()
  s.bot("a1", "dshx-1")
  return s
}

async function lent() {
  const s = await onIt()
  await attach(s)
  return s
}

async function withSecondExit() {
  const s = await lent()
  await s.manager.add({ label: "Osaka", config: OTHER_TEXT })
  s.uses("a1", "vpn-2")
  await s.manager.reserve("vpn-2", "a1", live())
  const network = s.exits.get("vpn-2")?.links[0]?.network
  s.bot("a1", network, "vpn-2")
  await s.manager.open("vpn-2", live())
  return s
}

describe("lending a phone to a bot with an exit", () => {
  it("adds one NIC on the phone's own network, and lets only its MAC through", async () => {
    const s = await onIt()
    expect(pathOf(s)).toMatchObject({ kind: "closed" })
    await s.manager.phones.check("vpn-1", "a1", PHONE, live())
    expect(insideNics(s)).toEqual({ lan1: "dshx-1" })
    expect(s.exits.get("vpn-1")?.phones).toBeUndefined()
    await attach(s)
    expect(insideNics(s)).toEqual({ lan1: "dshx-1", lan2: "dshp-41" })
    expect(s.incus.required(VM).devices.lan2).toMatchObject({
      "security.mac_filtering": "true",
      "security.ipv6_filtering": "true",
    })
    expect(linksIn(s)).toContain(MAC)
    expect(s.exits.get("vpn-1")?.phones).toEqual([
      { phoneId: "p1", botId: "a1", network: "dshp-41", slot: 2, mac: MAC },
    ])
    expect(pathOf(s)).toEqual({ kind: "open", address: "10.241.2.10", gateway: "10.241.2.1" })
    expect(s.exits.get("vpn-1")?.links).toHaveLength(1)
  })

  it("changes nothing when it is asked for again", async () => {
    const s = await lent()
    const before = s.exits.get("vpn-1")
    s.incus.log.length = 0
    await attach(s)
    expect(s.exits.get("vpn-1")).toEqual(before)
    expect(s.incus.log).toEqual([])
  })

  it("takes the NIC away on return, and the bot stays connected", async () => {
    const s = await lent()
    await s.manager.phones.detach("p1")
    expect(insideNics(s)).toEqual({ lan1: "dshx-1" })
    expect(linksIn(s)).not.toContain(MAC)
    expect(s.exits.get("vpn-1")).toMatchObject({ quarantine: null })
    expect(s.exits.get("vpn-1")).not.toHaveProperty("phones")
    expect(s.manager.state("vpn-1")).toMatchObject({ kind: "up" })
    expect(pathOf(s)).toMatchObject({ kind: "closed" })
  })

  it.each<[string, (s: Setup) => unknown, RegExp]>([
    [
      "there is no network for its VLAN, so no tunnel ends there",
      (s) => {
        s.incus.project["user.dsh-bots.phone-networks"] = "dshp-42"
      },
      /no network dshp-41/,
    ],
    [
      "the network's rules are not confirmed",
      (s) => {
        s.incus.project["user.dsh-bots.exit-rules"] = "dshx-1,dshx-2,dshx-3"
      },
      /not confirmed/,
    ],
    [
      "the network is also one for bots",
      (s) => {
        s.incus.project["user.dsh-bots.exit-networks"] = "dshx-1,dshx-2,dshp-41"
      },
      /also one for bots/,
    ],
    [
      "a bot's VM is on the network",
      (s) =>
        s.incus.add({
          name: "dsh-bot-b2",
          config: { [CONFIG_BOT_ID]: "b2", [CONFIG_OWNER]: "me" },
          devices: { eth0: { type: "nic", name: "eth0", network: "dshp-41" } },
        }),
      /another VM is on dshp-41/,
    ],
    [
      "a VM DSH did not make is on the network",
      (s) =>
        s.incus.add({
          name: "stranger",
          devices: { eth0: { type: "nic", name: "eth0", network: "dshp-41" } },
        }),
      /another VM is on dshp-41/,
    ],
  ])("is refused while %s", async (_what, change, reason) => {
    const s = await onIt()
    change(s)
    await expect(s.manager.phones.check("vpn-1", "a1", PHONE, live())).rejects.toThrow(reason)
    await expect(attach(s)).rejects.toThrow(reason)
    expect(insideNics(s)).toEqual({ lan1: "dshx-1" })
    expect(s.exits.get("vpn-1")?.phones).toBeUndefined()
  })

  it("is refused for a bot the exit does not have, and for a MAC in use", async () => {
    const s = await lent()
    await expect(attach(s, "vpn-1", "b2", { ...PHONE, phoneId: "p2", vlan: 42 })).rejects.toThrow(
      /not on this exit/,
    )
    await expect(attach(s, "vpn-1", "a1", { ...PHONE, phoneId: "p2", vlan: 42 })).rejects.toThrow(
      /MAC/,
    )
  })

  it("is refused while the exit does not work", async () => {
    const s = await onIt()
    s.gatewayOf("vpn-1").answers.exit = { kind: "unreachable", reason: "no answer" }
    await s.manager.check()
    await expect(s.manager.phones.check("vpn-1", "a1", PHONE, live())).rejects.toThrow(/no answer/)
    await expect(attach(s)).rejects.toThrow(/no answer/)
  })
})

describe("a phone that is on an exit", () => {
  it.each<[string, (s: Setup) => void]>([
    [
      "its network gets another VM",
      (s) =>
        void s.incus.add({
          name: "stranger",
          devices: { eth0: { type: "nic", name: "eth0", network: "dshp-41" } },
        }),
    ],
    [
      "its network is taken off the list",
      (s) => {
        s.incus.project["user.dsh-bots.phone-networks"] = ""
      },
    ],
    [
      "its rules are not confirmed any more",
      (s) => {
        s.incus.project["user.dsh-bots.exit-rules"] = "dshx-1,dshx-2,dshx-3"
      },
    ],
  ])("is cut off alone when %s", async (_what, change) => {
    const s = await lent()
    let told = 0
    s.manager.subscribe(() => {
      told += 1
    })
    change(s)
    told = 0
    await s.manager.check()
    expect(pathOf(s)).toMatchObject({ kind: "closed" })
    expect(told).toBeGreaterThan(0)
    expect(insideNics(s)).toEqual({ lan1: "dshx-1" })
    expect(linksIn(s)).not.toContain(MAC)
    expect(s.manager.state("vpn-1")).toMatchObject({ kind: "up" })
  })

  it("has no way out while the exit is in quarantine, and the gateway stays locked", async () => {
    const s = await lent()
    s.gatewayOf("vpn-1").set({ state: "broken", rules: "?", reason: "half open" })
    await s.manager.check()
    expect(pathOf(s)).toMatchObject({ kind: "closed", reason: expect.stringContaining("half") })
    await s.manager.phones.detach("p1")
    expect(insideNics(s)).toEqual({ lan1: "dshx-1" })
    expect(s.gatewayOf("vpn-1").status().state).toBe("locked")
  })

  it("comes back after DSH or the gateway restarted", async () => {
    const s = await lent()
    const again = s.open()
    expect(again.phones.path("vpn-1", "a1", PHONE)).toMatchObject({ kind: "closed" })
    await again.check()
    expect(again.phones.path("vpn-1", "a1", PHONE)).toMatchObject({ kind: "open" })
    expect(linksIn(s)).toContain(MAC)
  })

  it("keeps its way when the key of the exit changes", async () => {
    const s = await lent()
    await s.manager.replaceKey("vpn-1", OTHER_TEXT)
    await s.manager.check()
    expect(s.exits.get("vpn-1")).toMatchObject({ phones: [{ phoneId: "p1" }] })
    expect(pathOf(s)).toMatchObject({ kind: "open" })
  })

  it("moves with its bot to another exit, never on two gateways at once", async () => {
    const s = await withSecondExit()
    const both: boolean[] = []
    const update = s.incus.client.update.bind(s.incus.client)
    s.incus.client.update = async (name, change, signal) => {
      await update(name, change, signal)
      const at = (exitId: string) => Object.values(insideNics(s, exitId)).includes("dshp-41")
      both.push(at("vpn-1") && at("vpn-2"))
    }
    await s.manager.phones.check("vpn-2", "a1", PHONE, live())
    await attach(s, "vpn-2")
    expect(both).not.toContain(true)
    expect(Object.values(insideNics(s, "vpn-2"))).toContain("dshp-41")
    expect(s.exits.get("vpn-1")).not.toHaveProperty("phones")
    expect(pathOf(s, "vpn-2")).toMatchObject({ kind: "open" })
  })

  it("is dropped when its bot leaves the exit", async () => {
    const s = await lent()
    s.routes.set("a1", {
      route: { kind: "direct" },
      releasedFrom: "vpn-1",
      hold: null,
      revision: 2,
      updatedAt: 2,
    })
    await s.manager.tidy()
    expect(s.exits.get("vpn-1")).not.toHaveProperty("phones")
    expect(pathOf(s)).toMatchObject({ kind: "closed" })
  })

  it("does not hold for another bot, VLAN or MAC than the recorded ones", async () => {
    const s = await lent()
    expect(pathOf(s, "vpn-1", "b2")).toMatchObject({ kind: "closed" })
    expect(pathOf(s, "vpn-1", "a1", { ...PHONE, vlan: 42 })).toMatchObject({ kind: "closed" })
    expect(pathOf(s, "vpn-1", "a1", { ...PHONE, mac: "3c:b0:ed:00:00:42" })).toMatchObject({
      kind: "closed",
    })
    await attach(s, "vpn-1", "a1", { ...PHONE, mac: "3c:b0:ed:00:00:42" })
    expect(s.exits.get("vpn-1")?.phones).toEqual([
      expect.objectContaining({ mac: "3c:b0:ed:00:00:42" }),
    ])
    expect(linksIn(s)).not.toContain(MAC)
  })
})

describe("the room on one gateway", () => {
  it("is eight, bots and phones together", async () => {
    const s = await onIt()
    const crowd = (count: number) => {
      const record = s.exits.get("vpn-1")
      if (record === undefined) throw new Error("no exit")
      const others = Array.from({ length: count }, (_, at) => linkOf(`x${at}`, at + 101))
      s.exits.set("vpn-1", { ...record, links: [...record.links.slice(0, 1), ...others] })
    }
    crowd(7)
    await expect(s.manager.phones.check("vpn-1", "a1", PHONE, live())).rejects.toThrow(
      "an exit takes at most 8 bots and phones",
    )
    crowd(6)
    await s.manager.phones.check("vpn-1", "a1", PHONE, live())
  })
})

describe("a gateway with a phone that takes long to start", () => {
  const STOP = `stop ${VM}`
  const booting = async (s: Setup, bootMs: number) => {
    s.slowBoot("vpn-1", bootMs)
    s.incus.instances.set(VM, { ...s.incus.required(VM), status: "Stopped" })
    s.incus.log.length = 0
  }
  const timeToStop = async (s: Setup) => {
    await booting(s, Number.POSITIVE_INFINITY)
    const began = s.clock.now
    for (let round = 0; round < 400 && !s.incus.log.includes(STOP); round++) {
      await s.manager.check()
      s.clock.now += 1_000
    }
    expect(s.incus.log).toContain(STOP)
    return s.clock.now - began
  }

  it("gets more time for the NIC of the phone too", async () => {
    expect(await timeToStop(await lent())).toBeGreaterThan(await timeToStop(await onIt()))
  })

  it("keeps the phone closed until it answers, and opens it after without a stop", async () => {
    const s = await lent()
    await booting(s, 213_000)
    await s.manager.check()
    expect(pathOf(s)).toMatchObject({ kind: "closed" })
    s.clock.now += 60_000
    await s.manager.check()
    expect(pathOf(s)).toMatchObject({ kind: "open" })
    expect(s.incus.log).not.toContain(STOP)
  })

  it("keeps the NIC of a returned phone until it answers", async () => {
    const s = await lent()
    await booting(s, 213_000)
    await s.manager.check()
    s.incus.project["user.dsh-bots.exit-rules"] = ""
    s.incus.log.length = 0
    await s.manager.phones.detach("p1")
    expect(s.incus.log).toEqual([])
    expect(insideNics(s)).toHaveProperty("lan2")
    s.clock.now += 60_000
    await s.manager.check()
    expect(insideNics(s)).toEqual({ lan1: "dshx-1" })
    expect(s.incus.log).not.toContain(STOP)
  })
})

describe("phones that change places on an exit", () => {
  it("never swap a NIC under an open link, also when the next one gets the same number", async () => {
    const s = await lent()
    const other = { phoneId: "p2", vlan: 42, mac: "3c:b0:ed:00:00:42" }
    let release = () => {}
    const blocked = new Promise<void>((resolve) => {
      release = resolve
    })
    s.gatewayOf("vpn-1").onCall("probe-exit", () => blocked)
    const looking = s.manager.check()
    await new Promise((resolve) => setTimeout(resolve, 20))
    const returned = s.manager.phones.detach("p1")
    const next = attach(s, "vpn-1", "a1", other)
    await new Promise((resolve) => setTimeout(resolve, 20))
    release()
    await Promise.all([looking, returned, next])
    expect(s.exits.get("vpn-1")?.phones).toMatchObject([{ phoneId: "p2", slot: 2 }])
    expect(s.exits.get("vpn-1")?.quarantine).toBeNull()
    expect(s.manager.state("vpn-1")).toMatchObject({ kind: "up" })
    expect(insideNics(s)).toEqual({ lan1: "dshx-1", lan2: "dshp-42" })
    expect(pathOf(s, "vpn-1", "a1", other)).toMatchObject({ kind: "open" })
  })
})

describe("something else on a phone's network", () => {
  const spoofed = { answered: ["10.240.81.1"], passed: [] }

  it("cuts off only that phone when it answers as the VM host", async () => {
    const s = await onIt()
    s.gatewayOf("vpn-1").answers.hosts.set(2, spoofed)
    await expect(attach(s)).rejects.toThrow(/10\.240\.81\.1/)
    expect(pathOf(s)).toMatchObject({ kind: "closed" })
    expect(s.manager.state("vpn-1")).toMatchObject({ kind: "up" })
    expect(s.exits.get("vpn-1")?.quarantine).toBeNull()
    expect(insideNics(s)).toEqual({ lan1: "dshx-1" })
    expect(linksIn(s)).not.toContain(MAC)
  })

  it("is found on a phone that was fine before, and the phone is not tried again at once", async () => {
    const s = await lent()
    s.gatewayOf("vpn-1").answers.hosts.set(2, { answered: [], passed: ["forward"] })
    s.clock.now += 3_600_000
    let closedAt: string | undefined
    s.manager.subscribe(() => {
      const path = pathOf(s)
      if (path.kind === "closed") closedAt ??= path.reason
    })
    await s.manager.watch()
    await s.manager.open("vpn-1", live())
    expect(closedAt).toMatch(/forward/)
    expect(s.manager.state("vpn-1")).toMatchObject({ kind: "up" })
    expect(insideNics(s)).toEqual({ lan1: "dshx-1" })
    s.incus.log.length = 0
    await expect(attach(s)).rejects.toThrow(/forward/)
    expect(s.incus.log).toEqual([])
    s.gatewayOf("vpn-1").answers.hosts.clear()
    s.clock.now += 300_000
    await attach(s)
    expect(pathOf(s)).toMatchObject({ kind: "open" })
  })

  it("is asked for before the phone may go online", async () => {
    const s = await onIt()
    const seen: string[] = []
    s.gatewayOf("vpn-1").onCall("probe-host", async () => void seen.push(pathOf(s).kind))
    await attach(s)
    expect(seen).toContain("closed")
    expect(seen).not.toContain("open")
  })

  it("still stops the whole exit when it is on a bot's network", async () => {
    const s = await lent()
    s.gatewayOf("vpn-1").answers.hosts.set(1, spoofed)
    s.clock.now += 3_600_000
    await s.manager.check()
    expect(s.manager.state("vpn-1")).toMatchObject({ kind: "quarantined" })
  })

  it("does not stop the exit when the listed network is not there", async () => {
    const s = await onIt()
    const { networkState } = s.incus.client
    s.incus.client.networkState = async (name, signal) => {
      if (name === "dshp-41") throw new Error("no network dshp-41 in Incus")
      return networkState(name, signal)
    }
    s.incus.log.length = 0
    await expect(attach(s)).rejects.toThrow(/no network dshp-41 in Incus/)
    expect(s.incus.log).toEqual([])
    expect(s.manager.state("vpn-1")).toMatchObject({ kind: "up" })
  })
})

describe("the networks of phones", () => {
  it("are never given to a bot, also when they are on both lists", async () => {
    const s = await onIt()
    s.incus.project["user.dsh-bots.exit-networks"] = "dshx-1,dshp-41"
    s.uses("b2")
    s.bot("b2")
    await expect(s.manager.reserve("vpn-1", "b2", live())).rejects.toThrow(/no free network/)
  })

  it("show when their rules are not confirmed", async () => {
    const s = await onIt()
    s.incus.project["user.dsh-bots.exit-rules"] = "dshx-1,dshx-2,dshx-3,dshp-42"
    await s.manager.check()
    expect(s.manager.support()).toMatchObject({ unconfirmed: ["dshp-41"] })
  })
})

describe("a bot that leaves an exit others still use", () => {
  it("is taken off the open gateway before its NIC goes, so the exit stays up", async () => {
    const s = await onIt()
    s.uses("b2")
    s.bot("b2")
    await s.manager.reserve("vpn-1", "b2", live())
    await s.manager.open("vpn-1", live())
    s.bot("b2", "dshx-2")
    s.routes.delete("b2")
    s.incus.instances.delete("dsh-bot-b2")
    await s.manager.tidy()
    await s.manager.check()
    expect(insideNics(s)).toEqual({ lan1: "dshx-1" })
    expect(s.manager.state("vpn-1")).toMatchObject({ kind: "up" })
  })
})
