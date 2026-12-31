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
import { abilitiesOf } from "../../src/android-device/panel/abilities"
import { gestureOf } from "../../src/android-device/panel/gesture"
import { KNOWN_PROBLEMS, knownProblem } from "../../src/android-device/panel/problems"
import type { ScreenActions } from "../../src/android-device/panel/ScreenView"
import { SCREEN_CSS } from "../../src/android-device/panel/styles"
import { sendsText, TextField, type TextFieldProps } from "../../src/android-device/panel/TextField"
import type { ScreenDown, ScreenOutline } from "../../src/android-device/screen/contract"
import { PANEL_CSS as ANDROID_CSS } from "../../src/connector-android/client/styles"
import { PANEL_CSS as PHONE_CSS } from "../../src/connector-phone/client/styles"

const STILL = {
  type: "still",
  mediaType: "image/jpeg",
  data: "/9j/",
  width: 480,
  height: 1067,
  secure: false,
  screen: { width: 1080, height: 2400 },
  outline: null,
  takenAt: 1_000,
  ageMs: 0,
} as const

const LIVE: ScreenState = {
  status: "connected",
  frame: STILL,
  absent: null,
  trouble: null,
  heardAt: 10_000,
  retryAt: null,
  failure: null,
  holder: "agent",
  request: null,
  sending: null,
  typedId: null,
  typedNotes: [],
  problem: null,
}
const BLOCKED = { type: "absent", state: "blocked", reason: "network", detail: "no USB" } as const
const NOW = 10_500
const NO_ACTIONS: ScreenActions = {
  onReconnect: () => {},
  onTake: () => {},
  onRelease: () => {},
  onDecline: () => {},
  onStart: () => {},
  onGesture: () => {},
  onPress: () => {},
  onKey: () => {},
  onSend: () => {},
  onCancel: () => {},
}
const textIn =
  (texts: Readonly<Record<string, string>>) =>
  (key: string, params: Record<string, unknown> = {}) => {
    const text = texts[key]
    if (text === undefined) throw new Error(`no text ${key}`)
    return text.replace(/\{(\w+)\}/g, (_, name: string) => String(params[name]))
  }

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
    readonly sent: unknown[]
  }[] = []
  const turn = () => new Promise<void>((resolve) => setImmediate(resolve))
  const open = () => {
    const items: unknown[] = []
    let failure: Error | undefined
    let wake: () => void = () => {}
    const stream = {
      disposed: false,
      sent: [] as unknown[],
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
      send(item: unknown) {
        stream.sent.push(item)
      },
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
    await stream?.down({ type: "same", takenAt: 2_000, ageMs: 0 })
    expect(session.getSnapshot()).toMatchObject({
      frame: { ...STILL, takenAt: 2_000 },
      heardAt: 1_050,
    })
    at(20_000)
    await stream?.down({ ...STILL, ageMs: 9_000 })
    expect(session.getSnapshot().heardAt).toBe(11_000)
    expect(screenNotice(session.getSnapshot(), 20_000).key).toBe("late")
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
      { type: "same", takenAt: 2, ageMs: 0 },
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

describe("operating through the session", () => {
  const SELF = { type: "control", holder: "self", request: null } as const

  it("sends what the person does and shows how it ended", async () => {
    const { session, streams, at } = world()
    const [stream] = streams
    await stream?.down(STILL)
    session.take()
    await stream?.down(SELF)
    expect(session.getSnapshot().holder).toBe("self")
    session.key("back")
    at(5_000)
    session.sendText("hunter2")
    expect(stream?.sent).toEqual([
      { type: "take" },
      { type: "key", key: "back" },
      { type: "text", id: 1, value: "hunter2" },
    ])
    expect(session.getSnapshot().sending).toEqual({ id: 1, startedAt: 5_000, cancelling: false })
    expect(JSON.stringify(session.getSnapshot())).not.toContain("hunter2")
    session.cancelText()
    session.cancelText()
    expect(stream?.sent.slice(3)).toEqual([{ type: "cancelText", id: 1 }])
    expect(session.getSnapshot().sending?.cancelling).toBe(true)
    await stream?.down({ type: "not-typed", id: 1, code: "cancelled", message: "" })
    expect(session.getSnapshot()).toMatchObject({ sending: null, problem: { code: "cancelled" } })
    session.sendText("again")
    expect(session.getSnapshot().problem).toBeNull()
    await stream?.down({ type: "typed", id: 2, notes: ["clipboard_cleared"] })
    expect(session.getSnapshot()).toMatchObject({
      sending: null,
      typedId: 2,
      typedNotes: ["clipboard_cleared"],
    })
    await stream?.down({ type: "refused", code: "screen_changed", message: "x" })
    expect(session.getSnapshot().problem).toEqual({ code: "screen_changed", message: "x" })
    session.key("back")
    expect(session.getSnapshot()).toMatchObject({ typedNotes: [], problem: null })
    session.dispose()
  })

  it("keeps control while the person looks up a code in another tab, and only then", async () => {
    const { session, streams, show } = world()
    await streams[0]?.down(STILL)
    await streams[0]?.down(SELF)
    show(false)
    expect(streams[0]?.disposed).toBe(false)
    show(true)
    expect(streams).toHaveLength(1)
    await streams[0]?.down({ ...SELF, holder: "agent" })
    show(false)
    expect(streams[0]?.disposed).toBe(true)
    session.dispose()
  })

  it("closes at the end of control in a hidden tab", async () => {
    const { session, streams, show } = world()
    await streams[0]?.down(SELF)
    show(false)
    await streams[0]?.down({ ...SELF, holder: "agent" })
    expect(streams[0]?.disposed).toBe(true)
    expect(session.getSnapshot().status).toBe("paused")
    session.dispose()
  })

  it("holds nothing after the connection is lost", async () => {
    const { session, streams } = world()
    await streams[0]?.down(STILL)
    await streams[0]?.down(SELF)
    session.sendText("a")
    await streams[0]?.fail("cut")
    expect(session.getSnapshot()).toMatchObject({
      holder: "agent",
      sending: null,
      problem: { code: "lost" },
    })
    session.dispose()
  })
})

describe("what the person can do", () => {
  const can = (change: Partial<ScreenState>) => abilitiesOf({ ...LIVE, ...change }, NOW)

  it("depends on who operates and on the picture", () => {
    expect(can({})).toEqual({
      take: "take",
      release: null,
      start: false,
      touch: false,
      keys: false,
      type: false,
    })
    expect(can({ holder: "other" }).take).toBe("take.other")
    expect(can({ holder: "stopping" })).toMatchObject({ take: null, release: "release.stopping" })
    expect(can({ holder: "self" })).toMatchObject({ release: "release", touch: true, type: true })
    expect(can({ holder: "returning" })).toMatchObject({ take: null, release: null, touch: false })
    expect(can({ holder: "self", frame: null })).toMatchObject({ touch: false, type: false })
    expect(can({ status: "disconnected", holder: "self" })).toMatchObject({
      take: null,
      release: null,
      touch: false,
    })
  })

  it("is only waiting or cancelling while a text goes in", () => {
    const sending = { id: 1, startedAt: 0, cancelling: false }
    expect(can({ holder: "self", sending })).toMatchObject({
      release: "release",
      touch: false,
      type: false,
    })
  })

  it("takes no finger on a picture that may be out of date, but keys and text", () => {
    const self = { ...LIVE, holder: "self" } as const
    for (const [state, now] of [
      [self, 99_000],
      [{ ...self, trouble: "timed out" }, NOW],
    ] as const) {
      expect(abilitiesOf(state, now)).toMatchObject({ touch: false, keys: true, type: true })
      expect(abilitiesOf(state, now).release).toBe("release")
    }
  })

  it("starts a stopped Android, and takes over only what runs", () => {
    const stopped = { frame: null, absent: { type: "absent", state: "stopped" } } as const
    expect(can(stopped)).toMatchObject({ start: true, take: null })
    expect(can({ frame: null, absent: BLOCKED })).toMatchObject({ start: false, take: null })
  })
})

describe("a finger on the picture", () => {
  const box = { width: 240, height: 533.5 }
  const picture = { width: 480, height: 1067, screen: { width: 1080, height: 2400 } }
  const from = (x: number, y: number, at = 0) => ({ x, y, at })

  it("taps, holds or swipes in the picture's own pixels", () => {
    expect(gestureOf(from(120, 50), from(122, 51, 90), box, picture)).toEqual({
      type: "tap",
      x: 240,
      y: 100,
      durationMs: null,
      picture,
    })
    expect(gestureOf(from(120, 50), from(120, 50, 900), box, picture)).toMatchObject({
      type: "tap",
      durationMs: 900,
    })
    expect(gestureOf(from(120, 400), from(120, 100, 250), box, picture)).toEqual({
      type: "swipe",
      from: { x: 240, y: 800 },
      to: { x: 240, y: 200 },
      durationMs: 250,
      picture,
    })
  })

  it("stays inside the picture and inside the limits of time", () => {
    expect(gestureOf(from(10, 500), from(-50, 900, 90_000), box, picture)).toMatchObject({
      to: { x: 0, y: 1066 },
      durationMs: 3_000,
    })
    expect(gestureOf(from(1, 1), from(1, 1, 90_000), box, picture)).toMatchObject({
      durationMs: 10_000,
    })
  })
})

describe("the text field", () => {
  const press = (change: object) => ({
    key: "Enter",
    shiftKey: false,
    isComposing: false,
    keyCode: 13,
    ...change,
  })

  it("sends with Enter, but not in the middle of a conversion or with Shift", () => {
    expect(sendsText(press({}))).toBe(true)
    expect(sendsText(press({ shiftKey: true }))).toBe(false)
    expect(sendsText(press({ isComposing: true }))).toBe(false)
    expect(sendsText(press({ keyCode: 229 }))).toBe(false)
    expect(sendsText(press({ key: "a" }))).toBe(false)
  })

  const field = (value: string, change: Partial<TextFieldProps> = {}) =>
    renderToStaticMarkup(
      createElement(TextField, {
        t: textIn(SCREEN_EN),
        value,
        enabled: true,
        sending: null,
        now: 0,
        onValue: () => {},
        onSend: () => {},
        onCancel: () => {},
        ...change,
      }),
    )
  const sendDisabled = (html: string) => /<button[^>]*data-dsnd-send[^>]*disabled/.test(html)

  it("counts the characters left and holds back what cannot be typed", () => {
    expect(field("abc")).toContain("1997")
    for (const value of ["abc", "日本語 😀", "é\nñ", "x".repeat(2000)]) {
      expect(sendDisabled(field(value))).toBe(false)
    }
    expect(sendDisabled(field(""))).toBe(true)
    expect(field("")).not.toContain('role="alert"')
    for (const [value, key] of [
      ["a\tb", "text.unsupported"],
      ["x".repeat(2001), "text.too-long"],
      ["\n".repeat(51), "text.too-many-lines"],
    ] as const) {
      const html = field(value)
      expect(html).toContain(textIn(SCREEN_EN)(key, { characters: 2000, lineBreaks: 50 }))
      expect(sendDisabled(html)).toBe(true)
    }
    expect(sendDisabled(field("abc", { enabled: false }))).toBe(true)
  })

  it("shows how long it takes, and can be stopped once", () => {
    const sending = { id: 1, startedAt: 1_000, cancelling: false }
    const html = field("abc", { enabled: false, sending, now: 13_400 })
    expect(html).toContain("12 s")
    expect(html).toMatch(/<textarea[^>]*readOnly|<textarea[^>]*readonly/i)
    expect(html).toMatch(/data-dsnd-cancel/)
    const stopping = field("abc", { sending: { ...sending, cancelling: true }, now: 13_400 })
    expect(stopping).toMatch(/<button[^>]*data-dsnd-cancel[^>]*disabled/)
  })
})

const render = (state: ScreenState, texts = SCREEN_EN, now = NOW) =>
  renderToStaticMarkup(
    createElement(ScreenView, {
      t: textIn(texts),
      state,
      now,
      frame: { presentation: "popover", bounds: { width: "400px", height: "800px" } },
      reaches: "vm",
      actions: NO_ACTIONS,
    }),
  )

describe("a screen that forbids pictures", () => {
  const PASSWORD = {
    role: "EditText",
    label: "Device password",
    states: ["clickable", "focused", "password"],
    rect: { x: 0, y: 300, width: 1080, height: 100 },
  } as const
  const TITLE = { ...PASSWORD, role: "TextView", label: "Set a <b>password</b>", states: [] }
  const black = (change: Partial<ScreenOutline> = {}): Pick<ScreenState, "frame"> => ({
    frame: {
      ...STILL,
      secure: true,
      outline: {
        elements: [TITLE, PASSWORD],
        omitted: 0,
        current: true,
        problem: null,
        ...change,
      },
    },
  })
  const rows = (html: string) => html.match(/data-dsnd-element/g)?.length ?? 0
  const pressable = (html: string) =>
    [...html.matchAll(/<button[^>]*data-dsnd-element[^>]*>/g)].filter(
      ([button]) => !button.includes("disabled"),
    ).length

  it("shows its elements and says why, which a failed picture does not", () => {
    const html = render({ ...LIVE, ...black() })
    expect(html).toContain(SCREEN_EN["secure.title"])
    expect(html).toContain("Device password")
    expect(html).toContain("&lt;b&gt;")
    expect(html).toContain(SCREEN_EN["secure.state.password"])
    expect(rows(html)).toBe(2)
    expect(html).toContain("dsnd-picture")
    for (const holder of ["agent", "self"] as const) {
      expect(render({ ...LIVE, ...black(), holder })).toMatch(/dsnd-stage"[^>]*data-secure/)
      expect(render({ ...LIVE, holder })).not.toMatch(/dsnd-stage"[^>]*data-secure/)
    }
    const failed = render({ ...LIVE, trouble: "picture_failed: no picture" })
    expect(failed).not.toContain(SCREEN_EN["secure.title"])
    expect(render(LIVE)).not.toContain(SCREEN_EN["secure.title"])
  })

  it("lets only the person who operates press them, also those read before", () => {
    const self = { ...LIVE, holder: "self" } as const
    expect(pressable(render({ ...self, ...black() }))).toBe(1)
    expect(pressable(render({ ...LIVE, ...black() }))).toBe(0)
    expect(pressable(render({ ...self, ...black({ current: false }) }))).toBe(1)
    expect(pressable(render({ ...self, ...black(), trouble: "late" }))).toBe(0)
    const off = { ...PASSWORD, states: ["clickable", "disabled"] } as const
    expect(pressable(render({ ...self, ...black({ elements: [off] }) }))).toBe(0)
    const html = render({ ...self, ...black() })
    expect(html).toContain("<textarea")
    expect(html).toContain('data-dsnd-key="back"')
    expect(html).toMatch(/dsnd-picture[^>]*data-touch/)
  })

  it("says when the elements are old, missing or cannot be read", () => {
    expect(render({ ...LIVE, ...black({ current: false }) })).toContain(SCREEN_EN["secure.old"])
    expect(render({ ...LIVE, ...black({ current: false, elements: [] }) })).toContain(
      SCREEN_EN["secure.unread"],
    )
    expect(render({ ...LIVE, ...black({ elements: [] }) })).toContain(SCREEN_EN["secure.empty"])
    const failed = render({ ...LIVE, ...black({ current: false, problem: "automation_busy: x" }) })
    expect(failed).toContain(SCREEN_EN["secure.failed"])
    expect(failed).toContain("automation_busy: x")
    expect(render({ ...LIVE, ...black({ omitted: 7 }) })).toContain("7")
  })

  it("names the pressed element and the screen it was seen on, and no coordinates", async () => {
    const { session, streams } = world()
    const { frame } = black()
    await streams[0]?.down(frame)
    await streams[0]?.down({ type: "control", holder: "self", request: null })
    session.press(PASSWORD)
    const { role, label, rect } = PASSWORD
    expect(streams[0]?.sent).toEqual([
      { type: "press", element: { role, label, rect }, screen: STILL.screen },
    ])
    session.dispose()
  })
})

describe("the view of the screen", () => {
  it("shows who operates, the bot's request and what the person can use", () => {
    const request = { id: "r1", reason: "Log in to the bank", since: 1 }
    const asked = render({ ...LIVE, request })
    expect(asked).toContain("Log in to the bank")
    expect(asked).toContain(SCREEN_EN["holder.agent"])
    expect(asked).toContain("data-dsnd-take")
    expect(asked).toContain("data-dsnd-decline")
    expect(asked).not.toContain("<textarea")
    const self = render({ ...LIVE, request, holder: "self" })
    expect(self).not.toContain("data-dsnd-decline")
    expect(self).toContain("<textarea")
    expect(self).toContain('data-dsnd-key="back"')
    expect(self).toContain(SCREEN_EN["warning.vm"]?.replaceAll("'", "&#x27;"))
    const busy = render({
      ...LIVE,
      holder: "self",
      sending: { id: 1, startedAt: 0, cancelling: false },
    })
    expect(busy).toMatch(/<button[^>]*data-dsnd-key="back"[^>]*disabled/)
  })

  it("has its own words for every refusal of the helper", () => {
    for (const code of [
      "unsupported_field",
      "password_not_empty",
      "helper_unavailable",
      "helper_incompatible",
      "helper_crashed",
      "helper_failed",
      "automation_busy",
      "element_changed",
    ]) {
      expect(knownProblem(code)).toBe(code)
      const html = render({ ...LIVE, holder: "self", problem: { code, message: "raw" } })
      expect(html).not.toContain("raw")
    }
  })

  it("says that an unconfirmed text may have cost the clipboard", () => {
    expect(SCREEN_EN["problem.text_unconfirmed"]).toContain("clipboard")
    expect(SCREEN_JA["problem.text_unconfirmed"]).toContain(
      "文字が入っていれば、そのまま続けてください。入っていなければ送り直してください",
    )
    expect(SCREEN_JA["problem.text_unconfirmed"]).not.toContain("消して")
    expect(SCREEN_EN["problem.text_unconfirmed"]).not.toContain("clear")
  })

  it("says what sending a text cost or changed, until the next action", () => {
    const html = render({
      ...LIVE,
      holder: "self",
      typedNotes: ["clipboard_cleared", "spacing_changed"],
    })
    expect(html).toContain(SCREEN_EN["typed.clipboard_cleared"]?.replaceAll("'", "&#x27;"))
    expect(html).toContain(SCREEN_EN["typed.spacing_changed"])
    expect(render({ ...LIVE, holder: "self" })).not.toContain("data-dsnd-typed")
  })

  it("explains a known problem in its own words and an unknown one as it came", () => {
    const known = render({
      ...LIVE,
      holder: "self",
      problem: { code: "no_text_field", message: "raw" },
    })
    expect(known).toContain(SCREEN_EN["problem.no_text_field"]?.replaceAll("'", "&#x27;"))
    expect(known).not.toContain("raw")
    expect(render({ ...LIVE, problem: { code: "failed", message: "adb is gone" } })).toContain(
      "adb is gone",
    )
    for (const texts of [SCREEN_EN, SCREEN_JA]) {
      for (const code of KNOWN_PROBLEMS) {
        expect(() => render({ ...LIVE, problem: { code, message: "" } }, texts)).not.toThrow()
      }
      for (const holder of ["agent", "stopping", "self", "returning", "other"] as const) {
        expect(() => render({ ...LIVE, holder }, texts)).not.toThrow()
      }
    }
  })

  it("shows the picture in its shape, with the time it was taken", () => {
    const html = render(LIVE)
    expect(html).toContain('src="data:image/jpeg;base64,/9j/"')
    expect(html).toContain('width="480"')
    const taken = new Date(1_000)
    const two = (value: number) => String(value).padStart(2, "0")
    expect(html).toContain(
      `${two(taken.getHours())}:${two(taken.getMinutes())}:${two(taken.getSeconds())}`,
    )
    expect(html).not.toContain(SCREEN_EN["screen.reconnect"])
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
    const reasons = ["unassigned", "route", "network", "out-of-service"] as const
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
