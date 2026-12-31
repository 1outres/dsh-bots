import { describe, expect, it } from "vitest"
import type { PhoneDesk } from "../../src/connector-phone/host/desk"
import { fakeDesk, GUARDED, P1, P2, signal, sync as sweep } from "./support"

const phoneIn = (desk: PhoneDesk, id = "p1") => {
  const phone = desk.view().phones.find((entry) => entry.id === id)
  if (phone === undefined) throw new Error(`no phone ${id}`)
  return phone
}
const operate = (desk: PhoneDesk, botId = "b1") => desk.use(botId, signal(), async (phone) => phone)

const turn = () => new Promise((resolve) => setImmediate(resolve))
const sync = async (desk: PhoneDesk) => {
  await sweep(desk)
  await turn()
}

async function free(specs = [P1]) {
  const world = fakeDesk(specs)
  const desk = world.start()
  world.exits.onExit.add("b1")
  await sync(desk)
  await desk.act("b1", { type: "ready", phoneId: "p1" })
  return { ...world, desk }
}

async function lent() {
  const world = await free()
  await world.desk.act("b1", { type: "assign", phoneId: "p1" })
  await turn()
  return world
}

describe("a phone lent to a bot with a VPN exit", () => {
  it("is connected to the exit first and online after, and needs no word of the owner", async () => {
    const { desk, exits, phoneOf } = await lent()
    expect(exits.calls).toEqual([`attach p1 b1 41 ${P1.mac}`])
    expect(phoneOf().airplane).toBe(false)
    expect(phoneIn(desk)).toMatchObject({
      stage: "leased",
      exit: true,
      routed: true,
      network: "open",
      problem: null,
    })
    expect(phoneIn(desk).actions).not.toContain("route")
    await operate(desk)
    await expect(desk.act("b1", { type: "route", phoneId: "p1" })).rejects.toThrow(/VPN exit/)
  })

  it("goes offline before it leaves the gateway when it is returned", async () => {
    const { desk, exits, phoneOf } = await lent()
    phoneOf().calls.length = 0
    const order: string[] = []
    const { detach } = exits.phones
    exits.phones.detach = async (phoneId) => {
      order.push(phoneOf().airplane ? "offline first" : "still online")
      await detach(phoneId)
    }
    await desk.act("b1", { type: "release", phoneId: "p1" })
    expect(order).toEqual(["offline first"])
    expect(exits.attached("p1")).toBe(false)
    expect(phoneIn(desk)).toMatchObject({ stage: "kept", network: "closed" })
  })

  it("leaves the gateway also when it does not answer", async () => {
    const { desk, exits, phoneOf } = await lent()
    phoneOf().connection = "absent"
    await desk.act("b1", { type: "release", phoneId: "p1" })
    expect(exits.attached("p1")).toBe(false)
    expect(phoneIn(desk)).toMatchObject({ stage: "kept", network: "unknown" })
  })

  it("leaves the gateway when it is taken out of the settings", async () => {
    const world = await lent()
    await world.desk.close(AbortSignal.timeout(100))
    expect(world.exits.attached("p1")).toBe(true)
    await sync(world.start([]))
    expect(world.exits.attached("p1")).toBe(false)
  })

  it("stays on the gateway but offline while the connector is off", async () => {
    const { desk, bots, exits, phoneOf } = await lent()
    bots.set("b1", { name: "Ada", on: false })
    await sync(desk)
    expect(phoneOf().airplane).toBe(true)
    expect(exits.attached("p1")).toBe(true)
  })
})

describe("the screen of a phone behind a VPN exit", () => {
  const watched = async () => {
    const world = await lent()
    const { desk, phoneOf } = world
    phoneOf().secure = true
    expect(await desk.still("b1", signal())).toMatchObject({ state: "running", secure: true })
    expect(await desk.outline("b1", signal())).toMatchObject({ state: "read" })
    const asked = () => phoneOf().asked.filter((what) => what === "still" || what === "outline")
    const seen = asked().length
    const isHidden = async (reason: string) => {
      expect(await desk.still("b1", signal())).toMatchObject({ state: "blocked", reason })
      await expect(desk.outline("b1", signal())).rejects.toThrow()
      expect(asked()).toHaveLength(seen)
    }
    return { ...world, isHidden }
  }

  it.each([
    { addresses: [], gateway: null },
    { addresses: ["192.168.1.20"], gateway: "192.168.1.1" },
  ])(
    "is hidden, with its elements, when its way is no longer the exit: $addresses",
    async (way) => {
      const { desk, phoneOf, isHidden } = await watched()
      Object.assign(phoneOf(), way)
      await sync(desk)
      await isHidden("network")
    },
  )

  it("is hidden while the connector is off, and after the phone was returned", async () => {
    const { desk, bots, isHidden } = await watched()
    bots.set("b1", { name: "Ada", on: false })
    await sync(desk)
    await isHidden("network")
    await desk.act("b1", { type: "release", phoneId: "p1" })
    await isHidden("unassigned")
  })
})

describe("a phone is not lent to a bot with a VPN exit", () => {
  it.each<[string, (world: Awaited<ReturnType<typeof free>>) => void, RegExp]>([
    [
      "while the exit or its network is not ready",
      ({ exits }) => {
        exits.state.refusal = "the VM host has no network dshp-41"
      },
      /no network dshp-41/,
    ],
  ])("%s", async (_what, change, reason) => {
    const world = await free()
    change(world)
    const { desk, exits } = world
    await expect(desk.act("b1", { type: "assign", phoneId: "p1" })).rejects.toThrow(reason)
    await expect(desk.request("b1", "sign in")).rejects.toThrow(reason)
    expect(phoneIn(desk).stage).toBe("free")
    expect(desk.waits("b1")).toBe(false)
    expect(exits.calls).toEqual([])
  })

  it("without its MAC in the settings", async () => {
    const { desk } = await free([{ ...P1, mac: "" }])
    await expect(desk.act("b1", { type: "assign", phoneId: "p1" })).rejects.toThrow(/mac/)
  })
})

describe("a phone whose way out is wrong", () => {
  it.each<
    [string, (phone: ReturnType<Awaited<ReturnType<typeof lent>>["phoneOf"]>) => void, RegExp]
  >([
    [
      "gets no address, as without a tunnel",
      (phone) => {
        phone.addresses = []
        phone.gateway = null
      },
      /no address.*VLAN 41/,
    ],
    [
      "gets the address of another network",
      (phone) => {
        phone.addresses = ["192.168.1.20"]
        phone.gateway = "192.168.1.1"
      },
      /192\.168\.1\.20/,
    ],
    [
      "has an IPv6 address besides",
      (phone) => {
        phone.addresses = ["10.241.2.10", "2001:db8::5"]
      },
      /2001:db8::5/,
    ],
    [
      "has the address of a network over Bluetooth besides",
      (phone) => {
        phone.addresses = ["10.241.2.10", "192.168.44.7"]
      },
      /192\.168\.44\.7/,
    ],
    [
      "uses another gateway",
      (phone) => {
        phone.gateway = "10.241.2.99"
      },
      /10\.241\.2\.99/,
    ],
    [
      "shows another MAC than the settings",
      (phone) => {
        phone.mac = "ee:00:00:00:00:01"
        phone.addresses = []
        phone.gateway = null
      },
      /ee:00:00:00:00:01/,
    ],
  ])("is closed when it %s", async (_what, change, reason) => {
    const { desk, phoneOf } = await lent()
    change(phoneOf())
    await sync(desk)
    expect(phoneOf().airplane).toBe(true)
    expect(phoneIn(desk).problem).toMatch(reason)
    await expect(operate(desk)).rejects.toThrow(reason)
    expect(phoneOf().airplane).toBe(true)
  })

  it("stays closed when it does not answer, though it is lent", async () => {
    const { desk, phoneOf } = await free()
    phoneOf().connection = "absent"
    await desk.act("b1", { type: "assign", phoneId: "p1" })
    expect(phoneIn(desk)).toMatchObject({ stage: "leased", network: "unknown" })
    await expect(operate(desk)).rejects.toThrow(/stays offline|USB/)
  })
})

describe("what the owner did not restrict on a phone of an exit bot", () => {
  it.each(GUARDED)("is a warning, and the phone works, without %s", async (name) => {
    const { desk, phoneOf } = await free()
    phoneOf().restrictions = GUARDED.filter((other) => other !== name)
    expect(await desk.request("b1", "sign in")).toBe("assigned")
    await turn()
    expect(phoneIn(desk)).toMatchObject({
      stage: "leased",
      network: "open",
      problem: null,
      guard: { kind: "missing", names: [name] },
    })
    await operate(desk)
  })

  it("is no warning when everything is set, and follows what changes", async () => {
    const { desk, phoneOf } = await lent()
    expect(phoneIn(desk).guard).toBeNull()
    phoneOf().restrictions = []
    await sync(desk)
    expect(phoneIn(desk)).toMatchObject({
      network: "open",
      guard: { kind: "missing", names: [...GUARDED].sort() },
    })
    phoneOf().restrictions = GUARDED
    await sync(desk)
    expect(phoneIn(desk).guard).toBeNull()
  })

  it("is said to be unknown when the phone does not list it, and the phone still works", async () => {
    const { desk, phoneOf } = await lent()
    phoneOf().hidesRestrictions = true
    await sync(desk)
    expect(phoneIn(desk)).toMatchObject({
      network: "open",
      problem: null,
      guard: { kind: "unread", reason: expect.stringContaining("did not list") },
    })
    await operate(desk)
  })

  it("is read beside the rest, so a phone closes while the read hangs", async () => {
    const { desk, exits, phoneOf } = await lent()
    phoneOf().slowRestrictions = true
    await sync(desk)
    const reads = () => phoneOf().asked.filter((method) => method === "restrictions").length
    const before = reads()
    await operate(desk)
    exits.state.problem = "the VPN exit is in quarantine: leak"
    desk.routesChanged()
    await turn()
    expect(phoneOf().airplane).toBe(true)
    await sync(desk)
    expect(phoneIn(desk)).toMatchObject({ network: "closed" })
    expect(reads()).toBe(before)
    phoneOf().restrictions = []
    phoneOf().finishRestrictions?.()
    await turn()
    expect(phoneIn(desk)).toMatchObject({ network: "closed", guard: { kind: "missing" } })
  })

  it("does not reach a phone that was returned while it was read", async () => {
    const { desk, phoneOf } = await lent()
    phoneOf().slowRestrictions = true
    phoneOf().restrictions = []
    await sync(desk)
    await desk.act("b1", { type: "release", phoneId: "p1" })
    phoneOf().finishRestrictions?.()
    await turn()
    expect(phoneIn(desk)).toMatchObject({ stage: "kept", guard: null })
  })

  it("keeps DSH from ending no longer than before", async () => {
    const { desk, phoneOf } = await lent()
    phoneOf().slowRestrictions = true
    await sync(desk)
    await desk.close(AbortSignal.timeout(1_000))
    expect(phoneOf().airplane).toBe(true)
  })

  it("does not weaken the check of the way out", async () => {
    const { desk, phoneOf } = await lent()
    phoneOf().restrictions = []
    phoneOf().gateway = "192.168.1.1"
    await sync(desk)
    expect(phoneOf().airplane).toBe(true)
    await expect(operate(desk)).rejects.toThrow(/192\.168\.1\.1/)
  })

  it("is not asked for on the usual line, nor on a phone nobody has", async () => {
    const { desk, phoneOf } = await free()
    await desk.act("b2", { type: "assign", phoneId: "p1" })
    await desk.act("b2", { type: "route", phoneId: "p1" })
    await sync(desk)
    expect(phoneOf().asked).not.toContain("restrictions")
    expect(phoneIn(desk).guard).toBeNull()
  })
})

describe("what the panel must know before a phone is lent", () => {
  it("is whether the bot uses an exit, also while it has no phone", async () => {
    const { desk } = await free()
    expect(desk.usesExit("b1")).toBe(true)
    expect(desk.usesExit("b2")).toBe(false)
  })
})

describe("an exit that changes", () => {
  it("takes the phone offline at once when it stops working, and back when it works", async () => {
    const { desk, exits, phoneOf } = await lent()
    exits.phones.subscribe(() => void desk.routesChanged())
    exits.state.problem = "the VPN exit is in quarantine: leak"
    exits.changed()
    await sync(desk)
    expect(phoneOf().airplane).toBe(true)
    expect(phoneIn(desk)).toMatchObject({
      routed: false,
      problem: expect.stringContaining("quarantine"),
    })
    await expect(operate(desk)).rejects.toThrow(/quarantine/)
    exits.state.problem = null
    expect(desk.routesChanged()).toBe(true)
    await sync(desk)
    expect(phoneIn(desk)).toMatchObject({ routed: true, network: "open", problem: null })
    expect(desk.routesChanged()).toBe(false)
  })

  it("does not carry the owner's word for the usual line over to the exit, nor back", async () => {
    const world = fakeDesk()
    const desk = world.start()
    await sync(desk)
    await desk.act("b1", { type: "ready", phoneId: "p1" })
    await desk.act("b1", { type: "assign", phoneId: "p1" })
    await sync(desk)
    expect(world.phoneOf().airplane).toBe(true)
    await desk.act("b1", { type: "route", phoneId: "p1" })
    expect(phoneIn(desk)).toMatchObject({ exit: false, routed: true, network: "open" })
    expect(world.phoneOf().asked).not.toContain("path")
    world.exits.onExit.add("b1")
    world.exits.state.refusal = "no network dshp-41"
    desk.routesChanged()
    await sync(desk)
    expect(world.phoneOf().airplane).toBe(true)
    expect(phoneIn(desk)).toMatchObject({ exit: true, routed: false })
  })

  it("lets the phone go when its bot takes the usual line, which the owner must confirm", async () => {
    const { desk, exits, phoneOf } = await lent()
    exits.onExit.delete("b1")
    desk.routesChanged()
    await sync(desk)
    expect(phoneOf().airplane).toBe(true)
    expect(exits.attached("p1")).toBe(false)
    expect(phoneIn(desk).actions).toContain("route")
  })

  it("forgets the owner's word for the usual line once the phone was on an exit", async () => {
    const { desk, exits, phoneOf } = await free()
    exits.onExit.delete("b1")
    await desk.act("b1", { type: "assign", phoneId: "p1" })
    await desk.act("b1", { type: "route", phoneId: "p1" })
    expect(phoneOf().airplane).toBe(false)
    exits.onExit.add("b1")
    desk.routesChanged()
    await sync(desk)
    expect(phoneIn(desk)).toMatchObject({ exit: true, network: "open" })
    exits.onExit.delete("b1")
    desk.routesChanged()
    await sync(desk)
    expect(phoneOf().airplane).toBe(true)
    expect(phoneIn(desk)).toMatchObject({ exit: false, routed: false })
    expect(phoneIn(desk).actions).toContain("route")
  })

  it("touches no exit for a bot on the usual line", async () => {
    const { desk, exits } = await free([P1, P2])
    await desk.act("b2", { type: "assign", phoneId: "p1" })
    await desk.act("b2", { type: "route", phoneId: "p1" })
    await operate(desk, "b2")
    await desk.act("b2", { type: "release", phoneId: "p1" })
    expect(exits.calls).toEqual([])
  })
})
