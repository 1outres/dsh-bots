import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import {
  ScreenSession,
  type ScreenState,
  ScreenView,
  screenNotice,
} from "../../src/android-device/entries/screen-panel"
import { SCREEN_EN, SCREEN_JA } from "../../src/android-device/entries/screen-text"
import { SCREEN_CSS } from "../../src/android-device/panel/styles"
import type { ScreenDown } from "../../src/android-device/screen/contract"
import { PANEL_CSS as ANDROID_CSS } from "../../src/connector-android/client/styles"
import { PANEL_CSS as PHONE_CSS } from "../../src/connector-phone/client/styles"

const STILL = {
  type: "still",
  mediaType: "image/jpeg",
  data: "/9j/",
  width: 480,
  height: 1067,
  screen: { width: 1080, height: 2400 },
  takenAt: 1_000,
} as const

const LIVE: ScreenState = {
  status: "connected",
  frame: STILL,
  absent: null,
  trouble: null,
  heardAt: 10_000,
  retryAt: null,
  failure: null,
}
const BLOCKED = { type: "absent", state: "blocked", reason: "network", detail: "no USB" } as const
const NOW = 10_500

describe("what the panel says about the screen", () => {
  const keyOf = (change: Partial<ScreenState>, now = NOW) =>
    screenNotice({ ...LIVE, ...change }, now).key

  it("puts the most important state first", () => {
    const absent = { frame: null, absent: BLOCKED }
    const trouble = "timed out"
    expect(keyOf({ status: "disconnected", ...absent, trouble })).toBe("disconnected")
    expect(keyOf({ status: "paused", ...absent, trouble })).toBe("paused")
    expect(keyOf({ status: "connecting", ...absent, trouble })).toBe("connecting")
    expect(keyOf({ trouble, frame: null, absent: BLOCKED })).toBe("trouble")
    expect(keyOf(absent)).toBe("blocked.network")
    expect(keyOf({ frame: null, absent: { type: "absent", state: "stopped" } })).toBe("stopped")
    expect(keyOf({ frame: null, absent: { type: "absent", state: "booting" } })).toBe("booting")
    expect(keyOf({ frame: null })).toBe("connecting")
    expect(keyOf({})).toBe("live")
  })

  it("says that the picture is late, by the time of this browser", () => {
    expect(keyOf({}, 18_000)).toBe("live")
    expect(screenNotice(LIVE, 19_400)).toMatchObject({
      key: "late",
      params: { seconds: 9 },
      dim: true,
    })
    expect(keyOf({ trouble: "timed out" }, 99_000)).toBe("trouble")
  })

  it("keeps the last picture, dimmed, only while it may come back", () => {
    expect(screenNotice(LIVE, NOW)).toMatchObject({ dim: false, reconnect: false })
    expect(screenNotice({ ...LIVE, status: "disconnected" }, NOW)).toMatchObject({
      dim: true,
      reconnect: true,
    })
    expect(screenNotice({ ...LIVE, trouble: "timed out" }, NOW).dim).toBe(true)
  })

  it("counts down to the next connection", () => {
    const state = { ...LIVE, status: "disconnected", retryAt: 14_200, failure: "cut" } as const
    expect(screenNotice(state, NOW)).toMatchObject({
      key: "reconnecting",
      params: { seconds: 4 },
      detail: "cut",
    })
  })
})

function world() {
  let time = 0
  let hidden = false
  const visibility = new Set<() => void>()
  const timers: { readonly ms: number; readonly work: () => void }[] = []
  const streams: {
    down(item: unknown): Promise<void>
    fail(message: string): Promise<void>
    disposed: boolean
  }[] = []
  const turn = () => new Promise<void>((resolve) => setImmediate(resolve))
  const open = () => {
    const items: unknown[] = []
    let failure: Error | undefined
    let wake: () => void = () => {}
    const stream = {
      disposed: false,
      async down(item: unknown) {
        items.push(item)
        wake()
        await turn()
      },
      async fail(message: string) {
        failure = new Error(message)
        wake()
        await turn()
      },
    }
    streams.push(stream)
    return {
      send() {},
      end() {},
      dispose() {
        stream.disposed = true
        wake()
      },
      async *[Symbol.asyncIterator]() {
        for (;;) {
          const item = items.shift()
          if (item !== undefined) yield item as never
          else if (failure !== undefined) throw failure
          else if (stream.disposed) return
          else
            await new Promise<void>((resolve) => {
              wake = resolve
            })
        }
      },
    }
  }
  const session = new ScreenSession({
    open,
    page: {
      hidden: () => hidden,
      onChange(listener) {
        visibility.add(listener)
        return () => visibility.delete(listener)
      },
    },
    clock: {
      now: () => time,
      later(ms, work) {
        const timer = { ms, work }
        timers.push(timer)
        return () => {
          const at = timers.indexOf(timer)
          if (at >= 0) timers.splice(at, 1)
        }
      },
    },
  })
  return {
    session,
    streams,
    timers,
    visibility,
    show(value: boolean) {
      hidden = !value
      for (const listener of visibility) listener()
    },
    at: (value: number) => {
      time = value
    },
  }
}

describe("the session of a panel", () => {
  it("follows the pictures and what stands in their way", async () => {
    const { session, streams, at } = world()
    const [stream] = streams
    expect(session.getSnapshot()).toMatchObject({ status: "connecting", frame: null })
    at(50)
    await stream?.down(STILL)
    expect(session.getSnapshot()).toMatchObject({ status: "connected", frame: STILL, heardAt: 50 })
    at(1_050)
    await stream?.down({ type: "same", takenAt: 2_000 })
    expect(session.getSnapshot()).toMatchObject({
      frame: { ...STILL, takenAt: 2_000 },
      heardAt: 1_050,
    })
    await stream?.down({ type: "trouble", message: "timed out", retryInMs: 2_000 })
    expect(session.getSnapshot()).toMatchObject({ trouble: "timed out", frame: { data: "/9j/" } })
    await stream?.down({ type: "absent", state: "stopped" } satisfies ScreenDown)
    expect(session.getSnapshot()).toMatchObject({
      trouble: null,
      frame: null,
      absent: { state: "stopped" },
    })
    await stream?.down(STILL)
    expect(session.getSnapshot()).toMatchObject({ absent: null, frame: STILL })
    session.dispose()
    expect(stream?.disposed).toBe(true)
  })

  it("connects again by itself, later each time, or at once on request", async () => {
    const { session, streams, timers } = world()
    await streams[0]?.down(STILL)
    await streams[0]?.fail("the VM is gone")
    expect(session.getSnapshot()).toMatchObject({
      status: "disconnected",
      failure: "the VM is gone",
      retryAt: 2_000,
      frame: STILL,
    })
    timers.shift()?.work()
    expect(streams).toHaveLength(2)
    await streams[1]?.fail("the VM is gone")
    expect(timers.map((timer) => timer.ms)).toEqual([4_000])
    session.connect()
    expect(timers).toEqual([])
    expect(streams).toHaveLength(3)
    await streams[2]?.down(STILL)
    await streams[2]?.fail("again")
    expect(timers.map((timer) => timer.ms)).toEqual([2_000])
    session.dispose()
    expect(timers).toEqual([])
  })

  it("waits longer each time while the device gives no picture either", async () => {
    const { session, streams, timers } = world()
    const waits: (number | undefined)[] = []
    const trouble = { type: "trouble", message: "timed out", retryInMs: 2_000 }
    for (const at of [0, 1, 2]) {
      await streams[at]?.down(trouble)
      await streams[at]?.fail("timed out")
      waits.push(timers[0]?.ms)
      timers.shift()?.work()
    }
    expect(waits).toEqual([2_000, 4_000, 8_000])
    for (const item of [
      STILL,
      { type: "same", takenAt: 2 },
      { type: "absent", state: "stopped" },
    ]) {
      await streams.at(-1)?.down(item)
      await streams.at(-1)?.fail("cut")
      expect(timers[0]?.ms).toBe(2_000)
      timers.shift()?.work()
      await streams.at(-1)?.down(trouble)
      await streams.at(-1)?.fail("cut")
      expect(timers[0]?.ms).toBe(4_000)
      timers.shift()?.work()
    }
    session.dispose()
  })

  it("treats an item it does not know as a broken connection", async () => {
    const { session, streams } = world()
    await streams[0]?.down({ type: "still", mediaType: "text/html" })
    expect(session.getSnapshot()).toMatchObject({
      status: "disconnected",
      failure: "unknown screen item from the Host",
    })
    expect(streams[0]?.disposed).toBe(true)
    session.dispose()
  })

  it("closes the stream while nobody can see it", async () => {
    const { session, streams, show, timers, visibility } = world()
    await streams[0]?.down(STILL)
    show(false)
    expect(streams[0]?.disposed).toBe(true)
    expect(session.getSnapshot().status).toBe("paused")
    await new Promise((resolve) => setImmediate(resolve))
    expect(session.getSnapshot().status).toBe("paused")
    expect(timers).toEqual([])
    show(true)
    expect(streams).toHaveLength(2)
    expect(session.getSnapshot().status).toBe("connecting")
    session.dispose()
    expect(visibility.size).toBe(0)
  })
})

describe("the view of the screen", () => {
  const textIn =
    (texts: Readonly<Record<string, string>>) =>
    (key: string, params: Record<string, unknown> = {}) => {
      const text = texts[key]
      if (text === undefined) throw new Error(`no text ${key}`)
      return text.replace(/\{(\w+)\}/g, (_, name: string) => String(params[name]))
    }
  const render = (state: ScreenState, texts = SCREEN_EN, now = NOW) =>
    renderToStaticMarkup(
      createElement(ScreenView, {
        t: textIn(texts),
        state,
        now,
        frame: { presentation: "popover", bounds: { width: "400px", height: "800px" } },
        onReconnect: () => {},
      }),
    )

  it("shows the picture in its shape, with the time it was taken", () => {
    const html = render(LIVE)
    expect(html).toContain('src="data:image/jpeg;base64,/9j/"')
    expect(html).toContain('width="480"')
    const taken = new Date(1_000)
    const two = (value: number) => String(value).padStart(2, "0")
    expect(html).toContain(
      `${two(taken.getHours())}:${two(taken.getMinutes())}:${two(taken.getSeconds())}`,
    )
    expect(html).not.toContain("<button")
  })

  it("has no picture without a screen, but the reason", () => {
    const html = render({ ...LIVE, frame: null, absent: BLOCKED })
    expect(html).not.toContain("<img")
    expect(html).toContain("no USB")
    expect(render({ ...LIVE, status: "disconnected" })).toContain("<button")
  })

  it("speaks a change of the state, not every second of it", () => {
    const spoken = (state: ScreenState, now: number) =>
      /<span class="dsnd-spoken" role="status">([^<]*)</.exec(render(state, SCREEN_EN, now))?.[1]
    const cut = { ...LIVE, status: "disconnected", retryAt: 14_000 } as const
    expect(spoken(cut, 10_000)).toBe("Disconnected")
    expect(spoken(cut, 12_000)).toBe("Disconnected")
    expect(render(cut, SCREEN_EN, 12_000)).toMatch(/aria-hidden="true"[^>]*>.*in 2 s/)
    expect(spoken(LIVE, 30_000)).toBe(spoken(LIVE, 31_000))
    expect(spoken(LIVE, NOW)).not.toBe(spoken(LIVE, 30_000))
    expect(render(cut).match(/role="status"/g)).toHaveLength(1)
  })

  it("never cuts the picture: what does not fit is scrolled by the panel", () => {
    const rule = (css: string, name: string) =>
      new RegExp(`^\\.${name} \\{([^}]*)\\}`, "m").exec(css)?.[1] ?? ""
    expect(rule(SCREEN_CSS, "dsnd-stage")).toContain("flex: none")
    expect(rule(SCREEN_CSS, "dsnd-screen")).toContain("flex: none")
    expect(rule(PHONE_CSS, "dsph-body")).toContain("flex: none")
    for (const css of [rule(PHONE_CSS, "dsph-panel"), rule(ANDROID_CSS, "dsan-panel")]) {
      expect(css).toMatch(/max-height: var\(/)
      expect(css).toContain("overflow-y: auto")
    }
  })

  it("breaks a long reason between its sentences", () => {
    for (const texts of [SCREEN_EN, SCREEN_JA]) {
      expect(texts["screen.stopped"]).toMatch(/[.。]\n/)
    }
    expect(SCREEN_CSS).toMatch(/\.dsnd-empty \{[^}]*white-space: pre-line/)
  })

  it("has every text in both languages", () => {
    expect(Object.keys(SCREEN_JA).sort()).toEqual(Object.keys(SCREEN_EN).sort())
    const reasons = ["unassigned", "route", "network", "out-of-service", "pillow"] as const
    const states: ScreenState[] = [
      LIVE,
      { ...LIVE, trouble: "x" },
      { ...LIVE, status: "disconnected" },
      { ...LIVE, status: "disconnected", retryAt: 12_000 },
      { ...LIVE, status: "paused" },
      { ...LIVE, status: "connecting", frame: null },
      { ...LIVE, frame: null, absent: { type: "absent", state: "stopped" } },
      { ...LIVE, frame: null, absent: { type: "absent", state: "booting" } },
      ...reasons.map((reason) => ({ ...LIVE, frame: null, absent: { ...BLOCKED, reason } })),
    ]
    for (const texts of [SCREEN_EN, SCREEN_JA]) {
      for (const state of states) expect(() => render(state, texts)).not.toThrow()
      expect(() => render(LIVE, texts, 99_000)).not.toThrow()
    }
  })
})
