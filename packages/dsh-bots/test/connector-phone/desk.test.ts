import { describe, expect, it, vi } from "vitest"
import type { PhoneDesk } from "../../src/connector-phone/host/desk"
import type { PhoneSpec } from "../../src/connector-phone/host/inventory"
import { fakeDesk, P1, P2, signal, sync } from "./support"

const phoneIn = (desk: PhoneDesk, id = "p1") => {
  const phone = desk.view().phones.find((entry) => entry.id === id)
  if (phone === undefined) throw new Error(`no phone ${id}`)
  return phone
}

const operate = (desk: PhoneDesk, botId: string) =>
  desk.use(botId, signal(), async (phone) => phone)

async function lent(specs = [P1]) {
  const world = fakeDesk(specs)
  const desk = world.start()
  await sync(desk)
  await desk.act("b1", { type: "ready", phoneId: "p1" })
  await desk.act("b1", { type: "assign", phoneId: "p1" })
  await desk.act("b1", { type: "route", phoneId: "p1" })
  await sync(desk)
  return { ...world, desk }
}

describe("setting a phone up", () => {
  it("marks the phone, keeps it offline and frees it", async () => {
    const world = fakeDesk()
    const desk = world.start()
    await sync(desk)
    expect(phoneIn(desk)).toMatchObject({
      stage: "setup",
      bot: null,
      actions: ["ready", "assign", "break", "retire"],
    })
    world.phoneOf().airplane = false
    await desk.act("b1", { type: "ready", phoneId: "p1" })
    expect(phoneIn(desk).stage).toBe("free")
    expect(world.phoneOf().markWritten).toMatch(/^abcd-/)
    expect(world.phoneOf().airplane).toBe(true)
  })

  it("refuses a phone that is not there or carries a mark of its own", async () => {
    const world = fakeDesk()
    const desk = world.start()
    await sync(desk)
    world.phoneOf().connection = "unauthorized"
    await expect(desk.act("b1", { type: "ready", phoneId: "p1" })).rejects.toThrow(/USB debugging/)
    world.phoneOf().connection = "ready"
    world.phoneOf().markWritten = "ffff"
    await expect(desk.act("b1", { type: "ready", phoneId: "p1" })).rejects.toThrow(
      /factory settings/,
    )
    expect(phoneIn(desk).stage).toBe("setup")
  })

  it("goes on where it stopped when DSH ended between the mark and the record", async () => {
    const world = fakeDesk()
    const desk = world.start()
    await sync(desk)
    const record = structuredClone(world.rows.get("pool"))
    await desk.act("b1", { type: "ready", phoneId: "p1" })
    if (record !== undefined) world.rows.set("pool", record)
    const again = world.start()
    await again.act("b1", { type: "ready", phoneId: "p1" })
    expect(phoneIn(again).stage).toBe("free")
  })
})

describe("the network", () => {
  it("opens only for a lent phone whose bot has it on and whose route is confirmed", async () => {
    const world = fakeDesk()
    const desk = world.start()
    await sync(desk)
    await desk.act("b1", { type: "ready", phoneId: "p1" })
    await desk.act("b1", { type: "assign", phoneId: "p1" })
    await sync(desk)
    expect(world.phoneOf().airplane).toBe(true)
    expect(phoneIn(desk).actions).toContain("route")
    await expect(operate(desk, "b1")).rejects.toThrow(/VLAN 41/)
    await desk.act("b1", { type: "route", phoneId: "p1" })
    await operate(desk, "b1")
    expect(world.phoneOf().airplane).toBe(false)
    expect(phoneIn(desk).network).toBe("open")
  })

  it("closes when the connector is turned off, and opens again with the same data", async () => {
    const { desk, bots, phoneOf } = await lent()
    bots.set("b1", { name: "Ada", on: false })
    await sync(desk)
    expect(phoneOf().airplane).toBe(true)
    expect(phoneIn(desk)).toMatchObject({ stage: "leased", bot: "Ada", network: "closed" })
    await expect(operate(desk, "b1")).rejects.toThrow(/off/)
    bots.set("b1", { name: "Ada", on: true })
    await sync(desk)
    expect(phoneOf().airplane).toBe(false)
  })

  it("closes after a release, and tries again while the phone does not answer", async () => {
    const { desk, phoneOf } = await lent()
    phoneOf().connection = "absent"
    await desk.act("b1", { type: "release", phoneId: "p1" })
    await sync(desk)
    expect(phoneIn(desk)).toMatchObject({ stage: "kept", network: "unknown", connection: "absent" })
    phoneOf().connection = "ready"
    await sync(desk)
    expect(phoneOf().airplane).toBe(true)
    expect(phoneIn(desk).network).toBe("closed")
  })

  it("closes again when it opened wrong, and lets no call through", async () => {
    const { desk, phoneOf } = await lent()
    phoneOf().airplane = true
    phoneOf().joins = "home"
    phoneOf().calls.length = 0
    await sync(desk)
    expect(phoneOf().calls).toEqual(["online bot-1", "offline"])
    expect(phoneIn(desk).problem).toMatch(/wrong_network/)
    await expect(operate(desk, "b1")).rejects.toThrow(/wrong_network/)
  })

  it("says so when it could not be closed", async () => {
    const { desk, bots, phoneOf, warnings } = await lent()
    phoneOf().refusesOffline = true
    bots.set("b1", { name: "Ada", on: false })
    await sync(desk)
    await sync(desk)
    expect(phoneIn(desk)).toMatchObject({ network: "unknown", problem: "network_not_closed" })
    expect(warnings).toHaveLength(1)
  })

  it("closes a phone that is set up, free or out of service", async () => {
    const { desk, phoneOf } = await lent()
    await desk.act("b1", { type: "break", phoneId: "p1" })
    await sync(desk)
    expect(phoneOf().airplane).toBe(true)
    expect(phoneIn(desk).stage).toBe("broken")
  })
})

describe("operating a phone", () => {
  it("is for the bot that has it, and for no other", async () => {
    const { desk } = await lent()
    expect((await operate(desk, "b1")).epoch).toContain("p1#1")
    await expect(operate(desk, "b2")).rejects.toThrow(/phone_request/)
    await desk.act("b1", { type: "release", phoneId: "p1" })
    await expect(operate(desk, "b1")).rejects.toThrow(/phone_request/)
  })

  it("stops when the phone's data is not the bot's any more", async () => {
    const { desk, phoneOf } = await lent()
    phoneOf().reset()
    await sync(desk)
    expect(phoneOf().airplane).toBe(true)
    await expect(operate(desk, "b1")).rejects.toThrow(/reset outside the pool/)
  })

  it("notices another process or another lease by its epoch", async () => {
    const { desk, phoneOf } = await lent()
    const first = (await operate(desk, "b1")).epoch
    expect((await operate(desk, "b1")).epoch).toBe(first)
    phoneOf().epoch = 2
    expect((await operate(desk, "b1")).epoch).not.toBe(first)
  })
})

async function typing(specs = [P1]) {
  const world = await lent(specs)
  const phone = world.phoneOf()
  const run = new AbortController()
  const call = world.desk.use("b1", run.signal, ({ device }) =>
    device.input({ kind: "type", text: "long", how: "field", replace: false }, run.signal),
  )
  call.catch(() => undefined)
  await vi.waitFor(() => expect(phone.finishInput).toBeDefined())
  return { ...world, phone, run, call }
}

describe("the network around a call", () => {
  it("is read right before and right after it", async () => {
    const { desk, phoneOf } = await lent()
    phoneOf().networkReads = 0
    await desk.use("b1", signal(), async () => {
      expect(phoneOf().networkReads).toBe(1)
    })
    expect(phoneOf().networkReads).toBe(2)
  })

  it("stops the call, and is closed, when the phone is on another network", async () => {
    const { desk, phoneOf } = await lent()
    phoneOf().joined = "home"
    let worked = false
    await expect(
      desk.use("b1", signal(), async () => {
        worked = true
      }),
    ).rejects.toThrow(/left its network/)
    expect(worked).toBe(false)
    expect(phoneOf().airplane).toBe(true)
    expect(phoneIn(desk)).toMatchObject({ network: "closed" })
    await operate(desk, "b1")
    expect(phoneIn(desk).network).toBe("open")
  })

  it("fails the call when it changed meanwhile", async () => {
    const { desk, phoneOf } = await lent()
    await expect(
      desk.use("b1", signal(), async () => {
        phoneOf().joined = "home"
      }),
    ).rejects.toThrow(/may have taken effect/)
    expect(phoneOf().airplane).toBe(true)
  })

  it("counts as another one once a second network or a SIM appears", async () => {
    for (const change of [{ saved: ["bot-1", "home"] }, { sim: "present" as const }]) {
      const { desk, phoneOf } = await lent()
      Object.assign(phoneOf(), change)
      await expect(operate(desk, "b1")).rejects.toThrow(/home|SIM/)
      expect(phoneOf().airplane).toBe(true)
    }
  })

  it("is still checked while a long call runs", async () => {
    const { desk, phone, call } = await typing()
    await sync(desk)
    expect(phone.stops).toBe(0)
    expect(phoneIn(desk)).toMatchObject({ network: "open", problem: null })
    phone.joined = "home"
    await sync(desk)
    expect(phone.airplane).toBe(true)
    expect(phone.stops).toBe(1)
    await expect(call).rejects.toThrow(/stopped/)
  })
})

describe("the regular check", () => {
  it("of one phone does not wait for another", async () => {
    const { desk, phone, call, phoneOf } = await typing([P1, P2])
    const slow = phoneOf("p2")
    slow.slowInspect = true
    const [first] = await desk.sweep()
    await first
    await vi.waitFor(() => expect(slow.finishInspect).toBeDefined())
    const [before, stuck] = [phone.inspections, slow.inspections]
    await desk.sweep()
    await vi.waitFor(() => expect(phone.inspections).toBeGreaterThan(before))
    expect(slow.inspections).toBe(stuck)
    slow.slowInspect = false
    slow.finishInspect?.()
    await sync(desk)
    await sync(desk)
    expect(slow.inspections).toBeGreaterThan(stuck)
    phone.finishInput?.()
    await call
  })
})

describe("the screen of a phone", () => {
  const blocked = (reason: string, detail: unknown = null) => ({ state: "blocked", reason, detail })

  it("is there for the bot that may use the phone, and only then", async () => {
    const world = fakeDesk()
    const desk = world.start()
    await sync(desk)
    const see = (botId = "b1") => desk.still(botId, signal())
    expect(await see()).toEqual(blocked("unassigned"))
    await desk.act("b1", { type: "assign", phoneId: "p1" })
    expect(await see()).toEqual(blocked("unassigned"))
    await desk.act("b1", { type: "ready", phoneId: "p1" })
    expect(await see()).toEqual(blocked("route"))
    await desk.act("b1", { type: "route", phoneId: "p1" })
    expect(await see()).toMatchObject({ state: "running", width: 480 })
    expect(await see("b2")).toEqual(blocked("unassigned"))
    world.phoneOf().connection = "absent"
    await sync(desk)
    expect(await see()).toEqual(blocked("network", expect.stringContaining("USB")))
    await desk.act("b1", { type: "break", phoneId: "p1" })
    expect(await see()).toEqual(blocked("out-of-service"))
    expect(world.phoneOf().asked.filter((asked) => asked === "still")).toHaveLength(1)
  })

  it("is not shown when the phone was released while the picture was taken", async () => {
    const { desk, phoneOf } = await lent()
    phoneOf().duringStill = () => desk.act("b1", { type: "release", phoneId: "p1" })
    expect(await desk.still("b1", signal())).toEqual(blocked("unassigned"))
  })

  it("has its elements read by the agent that operates, when pictures are forbidden", async () => {
    const { desk, phoneOf, roles } = await lent()
    phoneOf().secure = true
    roles.length = 0
    expect(await desk.still("b1", signal())).toMatchObject({ state: "running", secure: true })
    expect(roles).toEqual(["control"])
    expect(await desk.outline("b1", signal())).toEqual({ state: "read", elements: [], omitted: 0 })
    expect(roles).toEqual(["control", "operate"])
    await desk.act("b1", { type: "release", phoneId: "p1" })
    await expect(desk.outline("b1", signal())).rejects.toThrow()
    expect(phoneOf().asked.filter((asked) => asked === "outline")).toHaveLength(1)
  })

  it("is read during a call without counting as one", async () => {
    const { desk, phone, call } = await typing()
    expect(await desk.still("b1", signal())).toMatchObject({ state: "running" })
    phone.finishInput?.()
    await call
    let during = true
    phone.duringStill = async () => {
      during = desk.inUse("b1")
    }
    await desk.still("b1", signal())
    expect(during).toBe(false)
    expect(phone.stops).toBe(0)
  })
})

describe("turning a phone off", () => {
  it("ends a long call and closes the network at once", async () => {
    for (const end of ["off", "release"] as const) {
      const { desk, phone, call, bots } = await typing()
      if (end === "off") {
        bots.set("b1", { name: "Ada", on: false })
        desk.enforce()
      } else await desk.act("b1", { type: "release", phoneId: "p1" })
      await expect(call).rejects.toThrow(/stopped/)
      await vi.waitFor(() => expect(phone.airplane).toBe(true))
    }
  })

  it("does not wait for the check of another phone", async () => {
    const { desk, phone, call, bots, phoneOf } = await typing([P1, P2])
    phoneOf("p2").slowInspect = true
    const check = sync(desk)
    await vi.waitFor(() => expect(phoneOf("p2").finishInspect).toBeDefined())
    bots.set("b1", { name: "Ada", on: false })
    desk.enforce()
    await expect(call).rejects.toThrow(/stopped/)
    await vi.waitFor(() => expect(phone.airplane).toBe(true))
    phoneOf("p2").finishInspect?.()
    await check
  })

  it("breaks off a phone that is still joining its network", async () => {
    const { desk, phoneOf, bots } = await lent()
    const phone = phoneOf()
    phone.airplane = true
    phone.slowOnline = true
    const check = sync(desk)
    await vi.waitFor(() => expect(phone.failOnline).toBeDefined())
    bots.set("b1", { name: "Ada", on: false })
    desk.enforce()
    await check
    expect(phone.controlStops).toBe(1)
    await vi.waitFor(() => expect(phone.airplane).toBe(true))
  })

  it("leaves the phones alone that may stay online", async () => {
    const { desk, phone, call } = await typing()
    desk.enforce()
    expect(phone.stops).toBe(0)
    phone.finishInput?.()
    await call
  })
})

describe("a call that is given up", () => {
  it("is ended in the phone too, a failed one is not", async () => {
    const { desk, phoneOf } = await lent()
    const run = new AbortController()
    const call = desk.use("b1", run.signal, async () => {
      run.abort(new Error("cancelled"))
      throw run.signal.reason
    })
    await expect(call).rejects.toThrow("cancelled")
    expect(phoneOf().stops).toBe(1)
    await expect(
      desk.use("b1", signal(), async () => {
        throw new Error("stale_element")
      }),
    ).rejects.toThrow("stale_element")
    expect(phoneOf().stops).toBe(1)
  })
})

describe("the end of DSH or of the plugin", () => {
  it("closes every phone, also in the middle of a call", async () => {
    const { desk, phone, call } = await typing()
    await desk.close(signal())
    expect(phone.airplane).toBe(true)
    await expect(call).rejects.toThrow()
  })

  it("asks for nothing before it takes the phone offline", async () => {
    const { desk, phoneOf } = await lent()
    phoneOf().asked.length = 0
    await desk.close(signal())
    expect(phoneOf().asked).toEqual(["offline"])
    expect(phoneOf().controlStops).toBe(0)
  })

  it("breaks off a check or a joining that is under way", async () => {
    const checking = await lent()
    const phone = checking.phoneOf()
    phone.slowInspect = true
    const check = sync(checking.desk)
    await vi.waitFor(() => expect(phone.failInspect).toBeDefined())
    phone.asked.length = 0
    await checking.desk.close(signal())
    expect(phone.asked[0]).toBe("offline")
    expect(phone.airplane).toBe(true)
    await check

    const joining = await lent()
    const other = joining.phoneOf()
    other.airplane = true
    other.slowOnline = true
    const join = sync(joining.desk)
    await vi.waitFor(() => expect(other.failOnline).toBeDefined())
    other.asked.length = 0
    await joining.desk.close(signal())
    await join
    expect(other.asked).toEqual(["offline"])
    expect(other.airplane).toBe(true)
    expect([...checking.warnings, ...joining.warnings]).toEqual([])
  })

  it("leaves a phone alone that is offline or being set up", async () => {
    const world = fakeDesk([P1, P2])
    const desk = world.start()
    await sync(desk)
    await desk.act("b1", { type: "ready", phoneId: "p1" })
    world.phoneOf("p1").asked.length = 0
    world.phoneOf("p2").asked.length = 0
    await desk.close(signal())
    expect([...world.phoneOf("p1").asked, ...world.phoneOf("p2").asked]).toEqual([])
  })

  it("does not wait for a phone for ever, and says which one may be online", async () => {
    const { desk, phoneOf, warnings, rows } = await lent()
    phoneOf().slowOffline = true
    const deadline = new AbortController()
    const closed = desk.close(deadline.signal)
    deadline.abort()
    await closed
    expect(warnings.at(-1)).toMatch(/p1.*may still be online/)
    expect(rows.get("pool")?.phones[0]?.online).toBe(true)
  })
})

describe("changed settings", () => {
  const again = async (specs: readonly PhoneSpec[]) => {
    const old = await lent()
    const world = fakeDesk(specs, old.phones)
    const record = old.rows.get("pool")
    if (record !== undefined) world.rows.set("pool", record)
    const desk = world.start()
    return { ...world, desk, phone: old.phoneOf() }
  }

  it("close a lent phone that is not in them any more, once", async () => {
    const { desk, phone, rows } = await again([])
    expect(phone.airplane).toBe(false)
    await sync(desk)
    expect(phone.airplane).toBe(true)
    expect(rows.get("pool")?.phones[0]).toMatchObject({ online: false, serial: "S1" })
    phone.airplane = false
    await sync(desk)
    expect(phone.airplane).toBe(false)
  })

  it("go on trying while the removed phone does not answer", async () => {
    const { desk, phone } = await again([])
    phone.connection = "absent"
    await sync(desk)
    phone.connection = "ready"
    await desk.act("b1", { type: "release", phoneId: "p1" })
    expect(phone.airplane).toBe(true)
  })

  it("need a new confirmation for another SSID or VLAN", async () => {
    for (const change of [{ ssid: "new" }, { vlan: 99 }]) {
      const { desk, phone } = await again([{ ...P1, ...change }])
      await sync(desk)
      expect(phone.airplane).toBe(true)
      expect(phoneIn(desk)).toMatchObject({ stage: "leased", routed: false })
      expect(phoneIn(desk).actions).toContain("route")
      await expect(operate(desk, "b1")).rejects.toThrow(/confirms/)
    }
    const same = await again([{ ...P1, model: "another name" }])
    await sync(same.desk)
    expect(phoneIn(same.desk)).toMatchObject({ routed: true, network: "open" })
  })

  it("close the phone of the old serial before the new one counts", async () => {
    const { desk, phone, rows } = await again([{ ...P1, serial: "S9" }])
    await sync(desk)
    expect(phone.airplane).toBe(true)
    await sync(desk)
    expect(rows.get("pool")?.phones[0]?.serial).toBe("S9")
    await expect(operate(desk, "b1")).rejects.toThrow(/another phone/)
  })
})

describe("asking for a phone", () => {
  it("gives a free phone, or lets the bot wait for one", async () => {
    const world = fakeDesk()
    const desk = world.start()
    await sync(desk)
    expect(await desk.request("b1", "sign in")).toBe("waiting")
    expect(desk.view().waiting).toEqual([{ botId: "b1", bot: "Ada", reason: "sign in", since: 7 }])
    await desk.act("b2", { type: "ready", phoneId: "p1" })
    expect(phoneIn(desk)).toMatchObject({ stage: "leased", bot: "Ada" })
    expect(desk.view().waiting).toEqual([])
    await expect(desk.request("b1", "again")).rejects.toThrow(/already has a phone/)
  })
})

describe("another bot", () => {
  it("gets the phone after a real reset only", async () => {
    const { desk, phoneOf } = await lent()
    await expect(desk.act("b2", { type: "assign", phoneId: "p1" })).rejects.toThrow(
      /uses this phone/,
    )
    await desk.act("b1", { type: "release", phoneId: "p1" })
    expect(phoneIn(desk).actions).toEqual(["assign", "erase", "break", "retire"])
    await desk.act("b2", { type: "assign", phoneId: "p1" })
    expect(phoneIn(desk)).toMatchObject({ stage: "reset", bot: "Bob" })
    await expect(desk.act("b2", { type: "ready", phoneId: "p1" })).rejects.toThrow(
      /factory settings/,
    )
    phoneOf().reset()
    await desk.act("b2", { type: "ready", phoneId: "p1" })
    expect(phoneIn(desk)).toMatchObject({ stage: "leased", bot: "Bob", routed: false })
    await sync(desk)
    expect(phoneOf().airplane).toBe(true)
  })

  it("is not needed to take back the phone of a deleted bot", async () => {
    const { desk, bots, phoneOf } = await lent()
    bots.delete("b1")
    await sync(desk)
    expect(phoneIn(desk)).toMatchObject({ stage: "reset", bot: null })
    expect(phoneOf().airplane).toBe(true)
  })
})

describe("a phone that broke while it was online", () => {
  it("can be given up by the owner, and replaced under the same id", async () => {
    const old = await lent()
    const detach = { type: "detach", phoneId: "p1" } as const
    expect(phoneIn(old.desk).actions).not.toContain("detach")
    await expect(old.desk.act("b1", detach)).rejects.toThrow(/still answers/)
    old.phoneOf().connection = "absent"
    await sync(old.desk)

    const world = fakeDesk([{ ...P1, serial: "S9" }], old.phones)
    const record = old.rows.get("pool")
    if (record !== undefined) world.rows.set("pool", record)
    const desk = world.start()
    await sync(desk)
    expect(world.rows.get("pool")?.phones[0]).toMatchObject({ serial: "S1", online: true })
    expect(phoneIn(desk).actions).toContain("detach")
    await desk.act("b1", detach)
    await sync(desk)
    expect(world.rows.get("pool")?.phones[0]).toMatchObject({ serial: "S9", online: false })
    world.phoneOf().androidId = "b000000000000009"
    for (const type of ["release", "erase", "ready", "assign", "route"] as const) {
      await desk.act("b1", { type, phoneId: "p1" })
    }
    expect(phoneIn(desk)).toMatchObject({ stage: "leased", network: "open" })
  })
})

describe("setting up a phone that could go around its network", () => {
  it("is refused with a SIM or another saved network", async () => {
    const world = fakeDesk()
    const desk = world.start()
    await sync(desk)
    const ready = () => desk.act("b1", { type: "ready", phoneId: "p1" })
    for (const sim of ["present", "unknown"] as const) {
      world.phoneOf().sim = sim
      await expect(ready()).rejects.toThrow(/SIM/)
    }
    world.phoneOf().sim = "none"
    for (const saved of [["bot-1", "home"], ["home"], []]) {
      world.phoneOf().saved = saved
      await expect(ready()).rejects.toThrow(/"bot-1" and no other/)
    }
    world.phoneOf().saved = ["bot-1"]
    await ready()
    expect(phoneIn(desk).stage).toBe("free")
  })
})

describe("the inventory", () => {
  it("keeps the record of a phone that was taken out of it", async () => {
    const { bots: _, rows } = await lent()
    const other = fakeDesk([P2])
    const record = rows.get("pool")
    if (record !== undefined) other.rows.set("pool", record)
    const desk = other.start()
    await sync(desk)
    expect(phoneIn(desk)).toMatchObject({
      stage: "leased",
      bot: "Ada",
      listed: false,
      network: "closed",
    })
    expect(phoneIn(desk, "p2").stage).toBe("setup")
    await expect(operate(desk, "b1")).rejects.toThrow(/not in the settings/)
  })
})
