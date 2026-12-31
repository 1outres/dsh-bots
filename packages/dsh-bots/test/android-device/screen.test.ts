import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import type {
  ScreenCapture,
  ScreenDown,
  ScreenSource,
} from "../../src/android-device/screen/contract"
import { OUTLINE_TIMEOUT_MS } from "../../src/android-device/screen/outline-source"
import { parseScreenDown } from "../../src/android-device/screen/protocol"
import { createStillFeed } from "../../src/android-device/screen/still-feed"
import { createStillSource, STILL_TIMEOUT_MS } from "../../src/android-device/screen/still-source"

const picture = (data: string, takenAt = 0): ScreenCapture => ({
  state: "running",
  takenAt,
  mediaType: "image/jpeg",
  data,
  width: 480,
  height: 1067,
  secure: false,
  screen: { width: 1080, height: 2400 },
  outline: null,
})

function world() {
  let time = 0
  const timers = new Set<{ readonly at: number; readonly work: () => void }>()
  const captures: {
    readonly signal: AbortSignal
    answer(value: ScreenCapture | Error): Promise<void>
  }[] = []
  const turn = () => new Promise<void>((resolve) => setImmediate(resolve))
  const source: ScreenSource = {
    look: (signal) =>
      new Promise((resolve, reject) => {
        signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true })
        captures.push({
          signal,
          answer(value) {
            if (value instanceof Error) reject(value)
            else resolve(value)
            return turn()
          },
        })
      }),
  }
  const feed = createStillFeed(source, {
    now: () => time,
    later(ms, work) {
      const timer = { at: time + ms, work }
      timers.add(timer)
      return () => timers.delete(timer)
    },
  })
  const pass = async (ms: number) => {
    time += ms
    for (const timer of [...timers]) {
      if (timer.at > time) continue
      timers.delete(timer)
      timer.work()
    }
    await turn()
  }
  const watch = () => {
    const items: ScreenDown[] = []
    const leaving = new AbortController()
    let failure: unknown
    const ended = (async () => {
      try {
        for await (const item of feed.watch(leaving.signal)) items.push(item)
      } catch (error) {
        failure = error
      }
    })()
    return {
      items,
      failure: () => failure,
      async leave() {
        leaving.abort()
        await ended
        await turn()
      },
    }
  }
  const last = () => {
    const capture = captures.at(-1)
    if (capture === undefined) throw new Error("nothing was captured")
    return capture
  }
  return { feed, captures, pass, watch, last, turn, timers }
}

describe("the feed of stills", () => {
  it("takes the next still one second after the last one came, never two at a time", async () => {
    const { captures, pass, watch, last, turn } = world()
    const viewer = watch()
    await turn()
    expect(captures).toHaveLength(1)
    await pass(5_000)
    expect(captures).toHaveLength(1)
    await last().answer(picture("a", 4_000))
    expect(viewer.items).toEqual([
      expect.objectContaining({ type: "still", data: "a", takenAt: 4_000, ageMs: 1_000 }),
    ])
    await pass(999)
    expect(captures).toHaveLength(1)
    await pass(1)
    expect(captures).toHaveLength(2)
    await viewer.leave()
  })

  it("sends a picture that did not change only once, but says that it was checked", async () => {
    const { pass, watch, last, turn } = world()
    const viewer = watch()
    await turn()
    for (const [at, data] of ["a", "a", "b"].entries()) {
      await last().answer(picture(data, at * 1_000))
      await pass(1_000)
    }
    expect(viewer.items).toEqual([
      expect.objectContaining({ type: "still", data: "a", takenAt: 0 }),
      { type: "same", takenAt: 1_000, ageMs: 0 },
      expect.objectContaining({ type: "still", data: "b", takenAt: 2_000 }),
    ])
    await viewer.leave()
  })

  it("sends a screen that stays black again when its elements changed", async () => {
    const { pass, watch, last, turn } = world()
    const viewer = watch()
    await turn()
    const black = (label: string | null, current = true): ScreenCapture => {
      const rect = { x: 0, y: 0, width: 9, height: 9 }
      const elements = label === null ? [] : [{ role: "Button", label, states: [], rect }]
      const shown = picture("a")
      if (shown.state !== "running") throw new Error("no picture")
      return { ...shown, secure: true, outline: { elements, omitted: 0, current, problem: null } }
    }
    for (const capture of [black("Next"), black("Next"), black("Done"), black("Done", false)]) {
      await last().answer(capture)
      await pass(1_000)
    }
    expect(viewer.items.map((item) => item.type)).toEqual(["still", "same", "still", "still"])
    await viewer.leave()
  })

  it("looks less often while nothing changes, until something does or somebody nudges", async () => {
    const { feed, captures, pass, watch, last, turn } = world()
    const viewer = watch()
    await turn()
    const taken = async (data: string, wait: number) => {
      const before = captures.length
      await last().answer(picture(data))
      await pass(wait - 1)
      expect(captures).toHaveLength(before)
      await pass(1)
      expect(captures).toHaveLength(before + 1)
    }
    await taken("a", 1_000)
    for (let same = 1; same <= 4; same += 1) await taken("a", 1_000)
    await taken("a", 3_000)
    await taken("a", 3_000)
    await taken("b", 1_000)
    for (let same = 1; same <= 4; same += 1) await taken("b", 1_000)
    await last().answer(picture("b"))
    feed.nudge()
    await turn()
    await taken("b", 1_000)
    await viewer.leave()
  })

  it("does not wait after a nudge, and takes one more when it came during a capture", async () => {
    const { feed, captures, watch, last, turn, pass } = world()
    const viewer = watch()
    await turn()
    feed.nudge()
    feed.nudge()
    await turn()
    expect(captures).toHaveLength(1)
    await last().answer(picture("a"))
    expect(captures).toHaveLength(2)
    await last().answer(picture("b"))
    expect(captures).toHaveLength(2)
    feed.nudge()
    await turn()
    expect(captures).toHaveLength(3)
    await last().answer(picture("c"))
    await pass(1_000)
    expect(captures).toHaveLength(4)
    await viewer.leave()
    feed.nudge()
    await turn()
    expect(captures).toHaveLength(4)
  })

  it("serves all viewers from one capture, and a late one at once", async () => {
    const { captures, pass, watch, last, turn } = world()
    const first = watch()
    const second = watch()
    await turn()
    expect(captures).toHaveLength(1)
    await last().answer(picture("a"))
    await pass(900)
    const late = watch()
    await turn()
    expect(captures).toHaveLength(1)
    expect(late.items).toEqual([expect.objectContaining({ ageMs: 900 })])
    for (const viewer of [first, second, late]) {
      expect(viewer.items).toEqual([expect.objectContaining({ data: "a" })])
    }
    await first.leave()
    await second.leave()
    expect(captures[0]?.signal.aborted).toBe(false)
    await late.leave()
  })

  it("stops with the last viewer, also in the middle of a capture, and forgets the picture", async () => {
    const { captures, pass, watch, last, turn, timers } = world()
    const viewer = watch()
    await turn()
    await last().answer(picture("a"))
    await pass(1_000)
    await viewer.leave()
    expect(last().signal.aborted).toBe(true)
    await pass(60_000)
    expect(captures).toHaveLength(2)
    expect(timers.size).toBe(0)
    const again = watch()
    await turn()
    expect(captures).toHaveLength(3)
    expect(again.items).toEqual([])
    await last().answer(picture("a"))
    expect(again.items).toEqual([expect.objectContaining({ type: "still", data: "a" })])
    await again.leave()
  })

  it("keeps the capture for a viewer who comes just as the last one leaves", async () => {
    const { captures, watch, last, turn } = world()
    const viewer = watch()
    await turn()
    const leaving = viewer.leave()
    const next = watch()
    await leaving
    await turn()
    expect(captures).toHaveLength(1)
    expect(last().signal.aborted).toBe(false)
    await last().answer(picture("a"))
    expect(next.items).toEqual([expect.objectContaining({ data: "a" })])
    await next.leave()
  })

  it("says once why there is no picture, and shows the next one in full", async () => {
    const { pass, watch, last, turn } = world()
    const viewer = watch()
    await turn()
    const answers: ScreenCapture[] = [
      picture("a"),
      { state: "stopped" },
      { state: "stopped" },
      { state: "blocked", reason: "network", detail: "its network is closed" },
      picture("a"),
    ]
    for (const answer of answers) {
      await last().answer(answer)
      await pass(1_000)
    }
    expect(viewer.items).toEqual([
      expect.objectContaining({ type: "still", data: "a" }),
      { type: "absent", state: "stopped" },
      { type: "absent", state: "blocked", reason: "network", detail: "its network is closed" },
      expect.objectContaining({ type: "still", data: "a" }),
    ])
    await viewer.leave()
  })

  it("waits longer after every failure, and gives up after the fourth in a row", async () => {
    const { captures, pass, watch, last, turn } = world()
    const viewer = watch()
    await turn()
    await last().answer(new Error("timed out"))
    expect(viewer.items).toEqual([{ type: "trouble", message: "timed out", retryInMs: 2_000 }])
    await pass(1_999)
    expect(captures).toHaveLength(1)
    await pass(1)
    await last().answer(picture("a"))
    await pass(1_000)
    for (const wait of [2_000, 4_000, 8_000]) {
      await last().answer(new Error("timed out"))
      expect(viewer.items.at(-1)).toMatchObject({ type: "trouble", retryInMs: wait })
      await pass(wait)
    }
    expect(viewer.failure()).toBeUndefined()
    await last().answer(new Error("still broken"))
    expect(viewer.failure()).toEqual(new Error("still broken"))
    const taken = captures.length
    await pass(60_000)
    expect(captures).toHaveLength(taken)
  })
})

const JPEG = Buffer.from([
  0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, 0x04, 0x2b, 0x01, 0xe0, 1, 1, 0x11, 0, 0xff, 0xd9,
])
const ANSWER = {
  state: "running",
  format: "jpeg",
  width: 480,
  height: 1067,
  bytes: JPEG.byteLength,
  data: JPEG.toString("base64"),
  secure: false,
  screen: { width: 1080, height: 2400 },
}
const sourceOf = (answer: unknown) =>
  createStillSource(
    {
      call: async () => {
        if (answer instanceof Error) throw answer
        return answer
      },
    },
    "android",
  )
const signal = () => new AbortController().signal

describe("the still an agent answers", () => {
  it("is checked before anybody sees it", async () => {
    expect(await sourceOf(ANSWER).still(signal())).toEqual({
      state: "running",
      mediaType: "image/jpeg",
      data: ANSWER.data,
      width: 480,
      height: 1067,
      secure: false,
      screen: { width: 1080, height: 2400 },
    })
    expect(await sourceOf({ state: "booting" }).still(signal())).toEqual({ state: "booting" })
    const wrong = [
      { state: "off" },
      { state: "running" },
      { ...ANSWER, format: "png" },
      { ...ANSWER, width: 481 },
      { ...ANSWER, bytes: 3 },
      { ...ANSWER, data: "not base64!" },
      { ...ANSWER, bytes: 600 << 10 },
      { ...ANSWER, screen: { width: 0, height: 1 } },
      { ...ANSWER, secure: "no" },
    ]
    for (const answer of wrong) await expect(sourceOf(answer).still(signal())).rejects.toThrow()
  })

  it("is given up by the agent before the Host stops waiting", () => {
    const limits = readFileSync(
      new URL("../../rows/android-device/agent/dsh_android_device/limits.py", import.meta.url),
      "utf8",
    )
    const [, still, outline] =
      /^WATCH_BUDGET_S = \{"still": (\d+), "outline": (\d+)\}$/m.exec(limits) ?? []
    expect(STILL_TIMEOUT_MS).toBeGreaterThanOrEqual(Number(still) * 1_000 + 5_000)
    expect(OUTLINE_TIMEOUT_MS).toBeGreaterThanOrEqual(Number(outline) * 1_000 + 5_000)
  })
})

describe("what the browser gets", () => {
  it("is one of the known items", () => {
    const still = {
      type: "still",
      mediaType: "image/jpeg",
      data: "/9j/",
      width: 480,
      height: 1067,
      secure: false,
      screen: { width: 1080, height: 2400 },
      outline: null,
      takenAt: 5,
      ageMs: 7,
    }
    const element = {
      role: "Button",
      label: "Next",
      states: ["clickable"],
      rect: { x: 1, y: 2, width: 3, height: 4 },
    }
    const outline = { elements: [element], omitted: 1, current: true, problem: null }
    const items: ScreenDown[] = [
      still as ScreenDown,
      { ...still, secure: true, outline } as ScreenDown,
      { ...still, outline: { ...outline, current: false, problem: "busy" } } as ScreenDown,
      { type: "same", takenAt: 6, ageMs: 0 },
      { type: "absent", state: "booting" },
      { type: "absent", state: "blocked", reason: "unassigned", detail: null },
      { type: "trouble", message: "timed out", retryInMs: 2_000 },
    ]
    for (const item of items) expect(parseScreenDown(structuredClone(item))).toEqual(item)
    for (const item of [
      null,
      { type: "video" },
      { ...still, mediaType: "text/html" },
      { ...still, data: '"><script>' },
      { ...still, width: 0 },
      { ...still, secure: 1 },
      { ...still, ageMs: -1 },
      { type: "same", takenAt: 6 },
      { ...still, outline: undefined },
      { ...still, outline: { ...outline, current: "yes" } },
      { ...still, outline: { ...outline, elements: [{ ...element, rect: [1, 2, 3, 4] }] } },
      { ...still, outline: { ...outline, elements: [{ ...element, states: ["x"] }] } },
      { type: "same" },
      { type: "absent", state: "blocked", reason: "other", detail: null },
    ]) {
      expect(() => parseScreenDown(item)).toThrow("unknown screen item")
    }
  })
})
