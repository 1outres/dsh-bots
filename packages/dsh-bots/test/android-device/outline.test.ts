import { describe, expect, it } from "vitest"
import type {
  OutlineElement,
  OutlineReading,
  StillCapture,
} from "../../src/android-device/screen/contract"
import { createOutlineSource } from "../../src/android-device/screen/outline-source"
import { createScreenSource } from "../../src/android-device/screen/screen-source"

const signal = () => new AbortController().signal
const PASSWORD: OutlineElement = {
  role: "EditText",
  label: "Device password",
  states: ["clickable", "focused", "password"],
  rect: { x: 0, y: 300, width: 1080, height: 100 },
}
const still = (secure: boolean, width = 1080, height = 2400): StillCapture => ({
  state: "running",
  mediaType: "image/jpeg",
  data: "/9j/",
  width: 480,
  height: 1067,
  secure,
  screen: { width, height },
})

describe("the elements an agent names", () => {
  const sourceOf = (answer: unknown) =>
    createOutlineSource({ call: async () => answer }, "android").outline(signal())
  const wire = { ...PASSWORD, rect: [0, 300, 1080, 100] }

  it("are checked before anybody sees them", async () => {
    expect(await sourceOf({ state: "read", elements: [wire], omitted: 2 })).toEqual({
      state: "read",
      elements: [PASSWORD],
      omitted: 2,
    })
    for (const problem of [null, "timed_out: x"]) {
      const waiting = { state: "waiting", problem }
      expect(await sourceOf(waiting)).toEqual(waiting)
    }
    expect(await sourceOf({ state: "stopped" })).toEqual({ state: "waiting", problem: null })
    const emoji = { ...wire, label: `${"😀".repeat(200)}…` }
    await expect(sourceOf({ state: "read", elements: [emoji], omitted: 0 })).resolves.toBeDefined()
    for (const wrong of [
      {},
      { state: "read" },
      { state: "waiting" },
      { state: "read", elements: [{ ...wire, rect: [0, 1] }], omitted: 0 },
      { state: "read", elements: [{ ...wire, label: 5 }], omitted: 0 },
      { state: "read", elements: [{ ...wire, states: ["hunter2"] }], omitted: 0 },
      { state: "read", elements: Array.from({ length: 151 }, () => wire), omitted: 0 },
    ]) {
      await expect(sourceOf(wrong)).rejects.toThrow()
    }
  })
})

describe("the screen with its elements", () => {
  function world() {
    let shown: StillCapture = still(false)
    let answer: OutlineReading | Error = { state: "read", elements: [PASSWORD], omitted: 0 }
    let asked = 0
    let time = 0
    const source = createScreenSource(
      { still: async () => shown },
      {
        async outline() {
          asked += 1
          time += 6_000
          if (answer instanceof Error) throw answer
          return answer
        },
      },
      () => time,
    )
    const look = async () => {
      const seen = await source.look(signal())
      return seen.state === "running" ? seen.outline : seen
    }
    return {
      look,
      source,
      show: (next: StillCapture) => {
        shown = next
      },
      reply: (next: OutlineReading | Error) => {
        answer = next
      },
      asked: () => asked,
    }
  }

  it("asks for the elements only where pictures are forbidden", async () => {
    const { look, show, asked } = world()
    expect(await look()).toBeNull()
    show({ state: "stopped" })
    expect(await look()).toEqual({ state: "stopped" })
    expect(asked()).toBe(0)
    show(still(true))
    expect(await look()).toEqual({ elements: [PASSWORD], omitted: 0, current: true, problem: null })
    expect(asked()).toBe(1)
  })

  it("keeps the last elements while the device is busy, but not as current", async () => {
    const { look, show, reply } = world()
    show(still(true))
    reply({ state: "waiting", problem: null })
    expect(await look()).toEqual({ elements: [], omitted: 0, current: false, problem: null })
    reply({ state: "read", elements: [PASSWORD], omitted: 0 })
    await look()
    reply({ state: "waiting", problem: null })
    expect(await look()).toMatchObject({ elements: [PASSWORD], current: false, problem: null })
  })

  it("says why they cannot be read, and does not call the picture a failure", async () => {
    const { look, show, reply } = world()
    show(still(true))
    reply(new Error("automation_busy: another tool"))
    expect(await look()).toEqual({
      elements: [],
      omitted: 0,
      current: false,
      problem: "automation_busy: another tool",
    })
  })

  it("passes on why they are not read again yet, next to those read before", async () => {
    const { look, show, reply } = world()
    show(still(true))
    await look()
    reply({ state: "waiting", problem: "timed_out: x" })
    expect(await look()).toMatchObject({
      elements: [PASSWORD],
      current: false,
      problem: "timed_out: x",
    })
  })

  it("dates the picture when it came, not when its elements were read", async () => {
    const { source, show } = world()
    show(still(true))
    expect(await source.look(signal())).toMatchObject({ takenAt: 0 })
    expect(await source.look(signal())).toMatchObject({ takenAt: 6_000 })
  })

  it("forgets them once the screen turned or may be pictured again", async () => {
    for (const between of [still(true, 2400, 1080), still(false)]) {
      const { look, show, reply } = world()
      show(still(true))
      await look()
      reply({ state: "waiting", problem: null })
      show(between)
      await look()
      show(still(true))
      expect(await look()).toMatchObject({ elements: [], current: false })
    }
  })

  it("ends with the viewer in the middle of the elements", async () => {
    const leaving = new AbortController()
    const source = createScreenSource(
      { still: async () => still(true) },
      {
        async outline() {
          leaving.abort(new Error("left"))
          throw new Error("cut")
        },
      },
      () => 0,
    )
    await expect(source.look(leaving.signal)).rejects.toThrow("left")
  })
})
