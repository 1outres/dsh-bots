import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import type { InputNote } from "../../src/android-device/contract"
import type { ScreenDown, ScreenUp } from "../../src/android-device/screen/contract"
import {
  createInterrupter,
  INTERRUPT_TIMEOUT_MS,
} from "../../src/android-device/screen/interrupter"
import { type PersonDevice, PersonSeat } from "../../src/android-device/screen/person"
import { parseScreenUp } from "../../src/android-device/screen/protocol"
import { awaitHandoff, HumanControl } from "../../src/handoff"
import { AgentCallError } from "../../src/vm-agent"

const PRESSED = { role: "Button", label: "Pay", rect: { x: 1, y: 2, width: 3, height: 4 } }
const PICTURE = { width: 480, height: 1067, screen: { width: 1080, height: 2400 } }
const TAP = { type: "tap", x: 240, y: 100, durationMs: null, picture: PICTURE } as const
const turn = () => new Promise<void>((resolve) => setImmediate(resolve))
const interrupted = () => new AgentCallError("interrupted", "a person stopped this call")

function world() {
  const control = new HumanControl(() => 1, {
    thing: "the phone",
    requestTool: "phone_request_handoff",
    operating: { en: "operating" },
    waiting: { en: "waiting" },
    idle: { en: "idle" },
  })
  const sent: unknown[] = []
  const running: { fail(error: Error): void; done(): void }[] = []
  const interrupts: { done(): void; fail(error: Error): void }[] = []
  const flags: { hold: boolean; holdInterrupt: boolean; notes: InputNote[] } = {
    hold: false,
    holdInterrupt: false,
    notes: [],
  }
  const run = (what: unknown, gate: () => void) => {
    gate()
    sent.push(what)
    if (!flags.hold) return Promise.resolve()
    return new Promise<void>((resolve, reject) => {
      running.push({ done: resolve, fail: reject })
    })
  }
  const device: PersonDevice = {
    interrupt: () => {
      sent.push("interrupt")
      for (const call of running.splice(0)) call.fail(interrupted())
      if (!flags.holdInterrupt) return Promise.resolve()
      return new Promise<void>((resolve, reject) => {
        interrupts.push({ done: resolve, fail: reject })
      })
    },
    start: () => run("start", () => {}),
    input: (input, gate) => run(input, gate),
    text: { enter: (value, gate) => run({ text: value }, gate).then(() => flags.notes) },
  }
  const seat = () => {
    const items: ScreenDown[] = []
    let nudges = 0
    const person = new PersonSeat({
      botId: "b1",
      control,
      device,
      nudge: () => {
        nudges += 1
      },
      tell: (item) => items.push(item),
    })
    return {
      items,
      nudges: () => nudges,
      leave: () => person.leave(),
      async send(...ups: ScreenUp[]) {
        for (const up of ups) person.receive(up)
        await turn()
      },
      holder: () => {
        const last = items.filter((item) => item.type === "control").at(-1)
        return last?.type === "control" ? last.holder : undefined
      },
      problems: () => items.flatMap((item) => (item.type === "refused" ? [item.code] : [])),
      texts: () =>
        items.flatMap((item) =>
          item.type === "typed" || item.type === "not-typed"
            ? [[item.type, item.id, "code" in item ? item.code : null]]
            : [],
        ),
    }
  }
  return { control, sent, running, interrupts, flags, seat }
}

describe("taking over", () => {
  it("keeps the bot out at once, but lets the person in only after the bot's call ended", async () => {
    const { control, sent, interrupts, flags, seat } = world()
    flags.holdInterrupt = true
    const me = seat()
    expect(me.holder()).toBe("agent")
    await me.send({ type: "take" })
    expect(control.view("b1").controller).toBe("human")
    expect(me.holder()).toBe("stopping")
    await me.send(TAP, { type: "text", id: 1, value: "secret" })
    expect(sent).toEqual(["interrupt"])
    expect(me.problems()).toEqual(["not_in_control"])
    expect(me.texts()).toEqual([["not-typed", 1, "not_in_control"]])
    interrupts[0]?.done()
    await turn()
    expect(me.holder()).toBe("self")
    await me.send(TAP)
    expect(sent.at(-1)).toEqual({
      kind: "tap",
      at: { x: 541, y: 226 },
      expect_screen: { width: 1080, height: 2400 },
    })
    expect(me.nudges()).toBeGreaterThan(0)
  })

  it("gives control back to the bot when its call does not end", async () => {
    const { control, interrupts, flags, seat } = world()
    flags.holdInterrupt = true
    const me = seat()
    await me.send({ type: "take" })
    interrupts[0]?.fail(new Error("the device did not come to rest within 10 s"))
    await turn()
    expect(control.view("b1").controller).toBe("agent")
    expect(control.takeNotices("b1")).toEqual([])
    expect(me.holder()).toBe("agent")
    expect(me.items).toContainEqual({
      type: "refused",
      code: "take_failed",
      message: "the device did not come to rest within 10 s",
    })
  })

  it("can be called off while the bot's call is being stopped", async () => {
    const { control, sent, interrupts, flags, seat } = world()
    flags.holdInterrupt = true
    const me = seat()
    await me.send({ type: "take" }, { type: "release" })
    expect(control.view("b1").controller).toBe("agent")
    interrupts[0]?.done()
    await turn()
    expect(me.holder()).toBe("agent")
    await me.send(TAP)
    expect(sent).toEqual(["interrupt"])
  })

  it("moves from one viewer to another, and ends what the first one was doing", async () => {
    const { sent, flags, seat } = world()
    const [first, second] = [seat(), seat()]
    await first.send({ type: "take" })
    flags.hold = true
    await first.send({ type: "text", id: 1, value: "long" })
    await second.send({ type: "take" })
    expect([first.holder(), second.holder()]).toEqual(["other", "self"])
    expect(first.texts()).toEqual([["not-typed", 1, "interrupted"]])
    await first.send(TAP)
    expect(first.problems()).toEqual(["not_in_control"])
    expect(sent).toEqual(["interrupt", { text: "long" }, "interrupt"])
  })
})

describe("taking over again before the last try ended", () => {
  const twice = async () => {
    const made = world()
    made.flags.holdInterrupt = true
    const me = made.seat()
    await me.send({ type: "take" }, { type: "release" }, { type: "take" })
    expect(made.interrupts).toHaveLength(2)
    return { ...made, me }
  }

  it("waits for its own answer, not for the one before", async () => {
    const { me, sent, interrupts } = await twice()
    interrupts[0]?.done()
    await turn()
    expect(me.holder()).toBe("stopping")
    await me.send(TAP)
    expect(sent).toEqual(["interrupt", "interrupt"])
    interrupts[1]?.done()
    await turn()
    expect(me.holder()).toBe("self")
  })

  it("is not called off by the failure of the one before", async () => {
    const { me, control, interrupts } = await twice()
    interrupts[0]?.fail(new Error("too slow"))
    await turn()
    expect(control.view("b1").controller).toBe("human")
    expect(me.problems()).toEqual([])
    interrupts[1]?.done()
    await turn()
    expect(me.holder()).toBe("self")
  })
})

describe("a take from another window that is called off or fails", () => {
  const taken = async () => {
    const made = world()
    const [first, second] = [made.seat(), made.seat()]
    await first.send({ type: "take" })
    made.flags.holdInterrupt = true
    await second.send({ type: "take" })
    return { ...made, first, second }
  }

  it("lets the first person go on, once the device came to rest", async () => {
    for (const how of ["called off", "failed"] as const) {
      const { first, second, control, interrupts, sent } = await taken()
      if (how === "called off") await second.send({ type: "release" })
      else interrupts[0]?.fail(new Error("too slow"))
      await turn()
      expect([first.holder(), second.holder()]).toEqual(["stopping", "other"])
      expect(control.view("b1").controller).toBe("human")
      await first.send(TAP)
      expect(sent).not.toContainEqual(expect.objectContaining({ kind: "tap" }))
      interrupts[1]?.done()
      await turn()
      expect(first.holder()).toBe("self")
    }
  })

  it("does not go on stopping for a person who took it back in vain", async () => {
    const { first, second, interrupts, control } = await taken()
    await first.send({ type: "take" })
    interrupts[1]?.fail(new Error("too slow"))
    await turn()
    expect([first.holder(), second.holder()]).toEqual(["agent", "agent"])
    expect(first.problems()).toEqual(["take_failed"])
    expect(control.takeNotices("b1")).toEqual(["control-returned"])
  })

  it("tells the bot when the first person has gone meanwhile", async () => {
    const { first, second, control } = await taken()
    await first.leave()
    await second.send({ type: "release" })
    expect(control.view("b1").controller).toBe("agent")
    expect(control.takeNotices("b1")).toEqual(["control-returned"])
  })
})

describe("handing back", () => {
  it("ends the person's own call before the bot goes on", async () => {
    const { control, interrupts, flags, seat } = world()
    const me = seat()
    await me.send({ type: "take" })
    flags.hold = true
    flags.holdInterrupt = true
    await me.send({ type: "text", id: 1, value: "long" })
    await me.send({ type: "release" })
    expect(me.holder()).toBe("returning")
    expect(control.view("b1").controller).toBe("human")
    interrupts[0]?.done()
    await turn()
    expect(control.view("b1").controller).toBe("agent")
    expect(control.takeNotices("b1")).toEqual(["control-returned"])
    expect(me.texts()).toEqual([["not-typed", 1, "interrupted"]])
  })

  it("tells a waiting bot how it came about", async () => {
    for (const how of ["handed-back", "viewer-left"] as const) {
      const { control, seat } = world()
      const deps = { control, deadline: () => new AbortController().signal, now: () => 1 }
      const outcome = awaitHandoff(deps, "b1", "log in", 1, new AbortController().signal)
      const me = seat()
      expect(me.items.at(-1)).toMatchObject({ type: "control", request: { reason: "log in" } })
      await me.send({ type: "take" })
      if (how === "handed-back") await me.send({ type: "release" })
      else await me.leave()
      expect(await outcome).toMatchObject({ kind: "returned", how })
    }
  })

  it("leaves the request open when the viewer goes before the bot's call ended", async () => {
    const { control, flags, seat } = world()
    control.request("b1", "log in")
    flags.holdInterrupt = true
    const me = seat()
    await me.send({ type: "take" })
    await me.leave()
    expect(control.status("b1")).toMatchObject({ tone: "warning" })
    const told = me.items.length
    control.decline("b1")
    expect(me.items).toHaveLength(told)
  })

  it("passes a no on to the bot", async () => {
    const { control, seat } = world()
    const deps = { control, deadline: () => new AbortController().signal, now: () => 1 }
    const outcome = awaitHandoff(deps, "b1", "log in", 1, new AbortController().signal)
    await seat().send({ type: "decline" })
    expect(await outcome).toEqual({ kind: "declined" })
  })
})

describe("the person's input", () => {
  it("goes in order, one at a time", async () => {
    const { sent, running, flags, seat } = world()
    const me = seat()
    await me.send({ type: "take" })
    flags.hold = true
    const swipe = { type: "swipe", from: { x: 1, y: 900 }, to: { x: 1, y: 100 } } as const
    await me.send({ type: "key", key: "back" }, { ...swipe, durationMs: 300, picture: PICTURE })
    expect(sent).toEqual(["interrupt", { kind: "key", keys: ["back"] }])
    running.shift()?.done()
    await turn()
    expect(sent.at(-1)).toMatchObject({ kind: "swipe", duration_ms: 300 })
  })

  it("presses an element by what it is, so that the device can look for it first", async () => {
    const { sent, seat } = world()
    const me = seat()
    const element = { role: "Button", label: "Pay", rect: { x: 1, y: 2, width: 3, height: 4 } }
    const press = { type: "press", element, screen: PICTURE.screen } as const
    await me.send(press)
    expect(me.problems()).toEqual(["not_in_control"])
    await me.send({ type: "take" })
    await turn()
    await me.send(press)
    await turn()
    expect(sent.at(-1)).toEqual({
      kind: "press",
      element: { role: "Button", label: "Pay", rect: [1, 2, 3, 4] },
      expect_screen: PICTURE.screen,
    })
  })

  it("is refused while a text is on its way, and when too much waits", async () => {
    const { flags, seat } = world()
    const me = seat()
    await me.send({ type: "take" })
    flags.hold = true
    await me.send({ type: "text", id: 1, value: "a" }, TAP, { type: "text", id: 2, value: "b" })
    expect(me.problems()).toEqual(["busy"])
    expect(me.texts()).toEqual([["not-typed", 2, "busy"]])
    const other = world()
    const eager = other.seat()
    await eager.send({ type: "take" })
    other.flags.hold = true
    await eager.send(...Array.from({ length: 10 }, () => TAP))
    expect(eager.problems()).toEqual(["busy", "busy"])
  })

  it("passes on what sending a text cost", async () => {
    const { flags, seat } = world()
    const me = seat()
    await me.send({ type: "take" })
    await me.send({ type: "text", id: 1, value: "a" })
    flags.notes = ["clipboard_cleared"]
    await me.send({ type: "text", id: 2, value: "b" })
    expect(me.items.filter((item) => item.type === "typed")).toEqual([
      { type: "typed", id: 1, notes: [] },
      { type: "typed", id: 2, notes: ["clipboard_cleared"] },
    ])
  })

  it("reports why a text did not go in, and never the text", async () => {
    const { running, flags, seat } = world()
    const me = seat()
    await me.send({ type: "take" })
    await me.send({ type: "text", id: 1, value: "hunter2" })
    flags.hold = true
    await me.send({ type: "text", id: 2, value: "hunter2" })
    running.shift()?.fail(new AgentCallError("text_unconfirmed", "Read the field with {tree}"))
    await turn()
    await me.send(TAP)
    running.shift()?.fail(new Error("the phone cannot be used now: it was taken offline"))
    await turn()
    expect(me.texts()).toEqual([
      ["typed", 1, null],
      ["not-typed", 2, "text_unconfirmed"],
    ])
    expect(me.problems()).toEqual(["failed"])
    expect(JSON.stringify(me.items)).not.toContain("hunter2")
    expect(JSON.stringify(me.items)).not.toContain("{tree}")
  })

  it("stops a text on request, also one that was not sent yet", async () => {
    const { sent, running, flags, seat } = world()
    const me = seat()
    await me.send({ type: "take" })
    flags.hold = true
    await me.send({ type: "text", id: 1, value: "long" })
    await me.send({ type: "cancelText", id: 9 })
    expect(me.texts()).toEqual([])
    await me.send({ type: "cancelText", id: 1 })
    expect(me.texts()).toEqual([["not-typed", 1, "cancelled"]])
    await me.send(TAP, { type: "text", id: 2, value: "never" }, { type: "cancelText", id: 2 })
    running.shift()?.done()
    await turn()
    expect(me.texts().at(-1)).toEqual(["not-typed", 2, "cancelled"])
    expect(sent).not.toContainEqual({ text: "never" })
    expect(me.holder()).toBe("self")
  })

  it("starts a stopped device without taking it over", async () => {
    const { control, sent, seat } = world()
    const me = seat()
    await me.send({ type: "start" })
    expect(sent).toEqual(["start"])
    expect(control.view("b1").controller).toBe("agent")
    expect(me.nudges()).toBe(1)
  })
})

describe("what the browser may send", () => {
  it("is one of the known items, and nothing more", () => {
    const items: ScreenUp[] = [
      { type: "take" },
      { type: "release" },
      { type: "decline" },
      { type: "start" },
      TAP,
      { ...TAP, durationMs: 800 },
      {
        type: "swipe",
        from: { x: 1, y: 2 },
        to: { x: 3, y: 4 },
        durationMs: 300,
        picture: PICTURE,
      },
      { type: "key", key: "back" },
      { type: "text", id: 3, value: "日本 😀\nb" },
      { type: "press", element: PRESSED, screen: PICTURE.screen },
      { type: "cancelText", id: 3 },
    ]
    for (const item of items) expect(parseScreenUp(structuredClone(item))).toEqual(item)
    for (const item of [
      null,
      [],
      { type: "rfb" },
      { type: "take", more: 1 },
      { ...TAP, x: -1 },
      { ...TAP, x: 480 },
      { ...TAP, x: 1.5 },
      { ...TAP, durationMs: 10_001 },
      { ...TAP, picture: { width: 480, height: 1067 } },
      { type: "key", key: "power" },
      { type: "text", id: 1, value: "" },
      { type: "text", id: 1, value: "x".repeat(2001) },
      { type: "text", id: 1, value: "\n".repeat(51) },
      { type: "text", id: 1, value: "a\tb" },
      { type: "text", id: -1, value: "a" },
      { type: "press", element: PRESSED },
      { type: "press", element: { ...PRESSED, label: "x".repeat(402) }, screen: PICTURE.screen },
      {
        type: "press",
        element: { ...PRESSED, rect: { x: 0.5, y: 0, width: 1, height: 1 } },
        screen: PICTURE.screen,
      },
      { type: "press", element: { ...PRESSED, more: 1 }, screen: PICTURE.screen },
    ]) {
      expect(() => parseScreenUp(item)).toThrow()
    }
  })

  it("never shows up in the error about it", () => {
    const wrong = { type: "text", id: 1, value: "hunter2\t" }
    expect(() => parseScreenUp(wrong)).toThrow(/^(?!.*hunter2)/)
  })
})

describe("stopping the agent's calls", () => {
  const interrupter = (answer: unknown) =>
    createInterrupter({ call: async () => answer }, "android").interrupt()

  it("counts only when the device came to rest", async () => {
    await expect(interrupter({ idle: true })).resolves.toBeUndefined()
    await expect(interrupter({ idle: false })).rejects.toThrow(/did not come to rest/)
    await expect(interrupter({})).rejects.toThrow()
  })

  it("is over in the agent before the Host stops waiting", () => {
    const limits = readFileSync(
      new URL("../../rows/android-device/agent/dsh_android_device/limits.py", import.meta.url),
      "utf8",
    )
    const seconds = Number(/^HALT_WAIT_S = (\d+)$/m.exec(limits)?.[1])
    expect(INTERRUPT_TIMEOUT_MS).toBeGreaterThanOrEqual(seconds * 1_000 + 5_000)
  })
})
