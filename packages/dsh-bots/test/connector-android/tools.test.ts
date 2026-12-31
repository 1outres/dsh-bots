import { describe, expect, it, vi } from "vitest"
import { AgentCallError } from "../../src/vm-agent"
import { png } from "../vm-agent/png"
import {
  androidControl,
  execute,
  fakeAgent,
  HERE,
  RUNNING,
  runOf,
  session,
  toolNamed,
} from "./support"

const SCREEN = { width: 1080, height: 2400 }
const shot = () => {
  const data = png(SCREEN.width, SCREEN.height)
  return { format: "png", ...SCREEN, bytes: data.byteLength, data: data.toString("base64") }
}

describe("starting Android when a call needs it", () => {
  it("waits for the boot, runs the call once and says that Android was started", async () => {
    const progress = [
      { state: "booting", started: true },
      { state: "booting", started: false },
      RUNNING,
    ]
    const { device, calls } = fakeAgent({ start: () => progress.shift(), input: () => HERE })
    const result = await execute(toolNamed("key"), { keys: ["home"] }, runOf(session(device)))
    expect(calls.map((call) => call.method)).toEqual(["start", "start", "start", "input"])
    expect(result.text).toMatch(/Android was stopped and has been started/)
    expect(result.data).toEqual(HERE)
  })

  it("adds nothing when Android already runs", async () => {
    const { device } = fakeAgent({ input: () => HERE })
    const result = await execute(toolNamed("key"), { keys: ["home"] }, runOf(session(device)))
    expect(result.text).toBeUndefined()
  })

  it("gives up when the boot takes too long, without running the call", async () => {
    const boot = new AbortController()
    const { device, calls } = fakeAgent({
      start: () => {
        boot.abort()
        return { state: "booting", started: true }
      },
    })
    await expect(
      execute(
        toolNamed("key", () => boot.signal),
        { keys: ["home"] },
        runOf(session(device)),
      ),
    ).rejects.toThrow(/still starting/)
    expect(calls.map((call) => call.method)).toEqual(["start"])
  })

  it("forgets the screenshot of the Android that ran before", async () => {
    const progress = [RUNNING, { state: "running", started: true }]
    const { device } = fakeAgent({ start: () => progress.shift(), screenshot: shot })
    const android = session(device)
    await execute(toolNamed("screenshot"), {}, runOf(android))
    await expect(execute(toolNamed("tap"), { x: 1, y: 1 }, runOf(android))).rejects.toThrow(
      /^SCREENSHOT_REQUIRED/,
    )
  })

  it("forgets the screenshot when the boot takes too long", async () => {
    const boot = new AbortController()
    const progress = [RUNNING, { state: "booting", started: true }, RUNNING]
    const { device } = fakeAgent({
      start: () => {
        const next = progress.shift()
        if (next?.state === "booting") boot.abort()
        return next
      },
      screenshot: shot,
      input: () => HERE,
    })
    const android = session(device)
    await execute(toolNamed("screenshot"), {}, runOf(android))
    await expect(
      execute(
        toolNamed("key", () => boot.signal),
        { keys: ["home"] },
        runOf(android),
      ),
    ).rejects.toThrow(/still starting/)
    await expect(execute(toolNamed("tap"), { x: 1, y: 1 }, runOf(android))).rejects.toThrow(
      /^SCREENSHOT_REQUIRED/,
    )
  })

  it("forgets the screenshot when the boot is cancelled", async () => {
    const run = new AbortController()
    let starts = 0
    const { device } = fakeAgent({ screenshot: shot, input: () => HERE })
    const android = session({
      ...device,
      async start(signal) {
        starts += 1
        if (starts === 2) {
          run.abort()
          return { state: "booting", started: true }
        }
        signal.throwIfAborted()
        return { state: "running", started: false }
      },
    })
    await execute(toolNamed("screenshot"), {}, runOf(android))
    await expect(
      execute(toolNamed("key"), { keys: ["home"] }, runOf(android, { signal: run.signal })),
    ).rejects.toThrow()
    await expect(execute(toolNamed("tap"), { x: 1, y: 1 }, runOf(android))).rejects.toThrow(
      /^SCREENSHOT_REQUIRED/,
    )
  })

  it("reads the status without starting anything", async () => {
    const { device, calls } = fakeAgent({ status: () => ({ state: "stopped" }) })
    const result = await execute(toolNamed("status"), {}, runOf(session(device)))
    expect(result.data).toEqual({ state: "stopped" })
    expect(calls.map((call) => call.method)).toEqual(["status"])
  })
})

describe("points on the screen", () => {
  it("need a screenshot first", async () => {
    const { device, sent } = fakeAgent({})
    await expect(execute(toolNamed("tap"), { x: 1, y: 1 }, runOf(session(device)))).rejects.toThrow(
      /^SCREENSHOT_REQUIRED: .*android_screenshot/,
    )
    expect(sent()).toEqual([])
  })

  it("refer to the latest screenshot as the model got it", async () => {
    const { device, sent } = fakeAgent({
      screenshot: shot,
      input: () => ({ ...HERE, point: { x: 541, y: 1201 } }),
    })
    const run = runOf(session(device), { admit: { width: 540, height: 1200 } })
    const seen = await execute(toolNamed("screenshot"), {}, run)
    expect(seen.images).toHaveLength(1)
    expect(run.admitted[0]).toMatchObject({ mediaType: "image/png", name: "android.png" })
    await execute(toolNamed("tap"), { x: 270, y: 600, duration_ms: 800 }, run)
    await execute(toolNamed("swipe"), { from_x: 270, from_y: 1000, to_x: 270, to_y: 200 }, run)
    expect(sent().slice(1)).toEqual([
      {
        method: "input",
        params: {
          kind: "tap",
          at: { x: 541, y: 1201 },
          duration_ms: 800,
          expect_screen: SCREEN,
        },
      },
      {
        method: "input",
        params: {
          kind: "swipe",
          from: { x: 541, y: 2001 },
          to: { x: 541, y: 401 },
          duration_ms: 300,
          expect_screen: SCREEN,
        },
      },
    ])
  })

  it("can be an element instead, never both", async () => {
    const { device, sent } = fakeAgent({ input: () => HERE })
    const run = runOf(session(device))
    await execute(toolNamed("tap"), { element: "a1b2c3-3:7" }, run)
    expect(sent()).toEqual([
      { method: "input", params: { kind: "tap", at: { element: "a1b2c3-3:7" } } },
    ])
    await expect(
      execute(toolNamed("tap"), { element: "a1b2c3-3:7", x: 1, y: 1 }, run),
    ).rejects.toThrow(/not both/)
    await expect(execute(toolNamed("tap"), { element: "x" }, run)).rejects.toThrow(
      /not an element id/,
    )
    await expect(execute(toolNamed("tap"), { x: 1 }, run)).rejects.toThrow(/give x and y/)
  })

  it("are refused after the screen turned", async () => {
    const { device } = fakeAgent({
      screenshot: shot,
      input: new AgentCallError("screen_changed", "the screen is 2400x1080 now"),
    })
    const android = session(device)
    await execute(toolNamed("screenshot"), {}, runOf(android))
    await expect(execute(toolNamed("tap"), { x: 1, y: 1 }, runOf(android))).rejects.toThrow(
      /^SCREENSHOT_REQUIRED: the screen size changed/,
    )
    expect(android.frames.current()).toBeUndefined()
  })
})

describe("reading the screen", () => {
  it("asks for the tree with the documented defaults", async () => {
    const { device, sent } = fakeAgent({
      tree: () => ({ snapshot: 4, nodes: 1, ms: 9, tree: '[4:1] Button text="OK"' }),
    })
    const result = await execute(toolNamed("tree"), {}, runOf(session(device)))
    expect(sent()[0]?.params).toEqual({
      format: "text",
      max_nodes: 150,
      max_depth: 24,
      max_text: 80,
      geometry: false,
    })
    expect(result.text).toBe('snapshot 4: 1 elements\n[4:1] Button text="OK"')
  })

  it("finds elements and says when there are more", async () => {
    const { device, sent } = fakeAgent({
      find: () => ({ snapshot: 5, matches: 1, truncated: true, ms: 1, results: "[5:1] Button" }),
    })
    const run = runOf(session(device))
    const result = await execute(toolNamed("find"), { resource_id: "ok", limit: 1 }, run)
    expect(sent()[0]?.params).toMatchObject({ resource_id: "ok", limit: 1, format: "text" })
    expect(result.text).toBe(
      "snapshot 5: 1 matches (more exist: narrow the search or raise limit)\n[5:1] Button",
    )
    await expect(execute(toolNamed("find"), {}, run)).rejects.toThrow(/give role/)
  })

  it("shows a screenshot only to a model that takes it", async () => {
    const { device } = fakeAgent({ screenshot: shot })
    await expect(
      execute(toolNamed("screenshot"), {}, runOf(session(device), { caller: false })),
    ).rejects.toThrow(/calling model/)
    await expect(
      execute(toolNamed("screenshot"), {}, runOf(session(device), { admit: "no images" })),
    ).rejects.toThrow(/no images.*android_tree/)
  })

  it("refuses an image the agent misdescribes", async () => {
    const { device } = fakeAgent({ screenshot: () => ({ ...shot(), width: 1000 }) })
    await expect(execute(toolNamed("screenshot"), {}, runOf(session(device)))).rejects.toThrow(
      /not the size/,
    )
  })
})

describe("text, keys and apps", () => {
  it("passes text on, and the agent's refusal of what it cannot type", async () => {
    const { device } = fakeAgent({
      input: new AgentCallError("password_not_empty", "nothing was typed"),
    })
    const run = runOf(session(device))
    await expect(execute(toolNamed("type"), { text: "x" }, run)).rejects.toThrow(
      "password_not_empty: nothing was typed",
    )
    await expect(execute(toolNamed("type"), { text: "" }, run)).rejects.toThrow(/1 to 2000/)
    await expect(execute(toolNamed("type"), { text: "\n".repeat(51) }, run)).rejects.toThrow(
      /at most 50 line breaks/,
    )
  })

  it("sends Japanese and emoji, and replaces only when asked", async () => {
    const { device, sent } = fakeAgent({ input: () => HERE })
    const run = runOf(session(device))
    const text = `${"日本語😀".repeat(390)}\n終わり`
    await execute(toolNamed("type"), { text }, run)
    await execute(toolNamed("type"), { text: "new", replace: true }, run)
    expect(sent().map(({ params }) => params)).toEqual([
      { kind: "type", text, how: "field", replace: false },
      { kind: "type", text: "new", how: "field", replace: true },
    ])
  })

  it("sends keys only when asked, and says what is not certain", async () => {
    const { device, sent } = fakeAgent({
      input: (params) => ({
        ...HERE,
        notes:
          (params as { how: string }).how === "keys" ? ["not_confirmed"] : ["clipboard_cleared"],
      }),
    })
    const run = runOf(session(device))
    const keyed = await execute(toolNamed("type"), { text: "ls -l\n", how: "keys" }, run)
    expect(keyed.text).toMatch(/not confirmed.*android_screenshot/)
    expect(sent()[0]?.params).toEqual({
      kind: "type",
      text: "ls -l\n",
      how: "keys",
      replace: false,
    })
    const pasted = await execute(toolNamed("type"), { text: "日本" }, run)
    expect(pasted.text).toMatch(/clipboard.*empty now/)
    const { device: arranging } = fakeAgent({
      input: () => ({ ...HERE, notes: ["spacing_changed"] }),
    })
    const code = { text: "if x:\n    y" }
    const arranged = await execute(toolNamed("type"), code, runOf(session(arranging)))
    expect(arranged.text).toMatch(/spaces or line breaks/)
    expect(toolNamed("type").description).toMatch(/spaces or line breaks/)
    for (const args of [
      { text: "日本", how: "keys", replace: false },
      { text: "x".repeat(101), how: "keys", replace: false },
      { text: "x", how: "keys", replace: true },
    ]) {
      await expect(execute(toolNamed("type"), args, run)).rejects.toThrow(/how: "keys"/)
    }
    expect(sent()).toHaveLength(2)
  })

  it("reads and sets the clipboard within its limits", async () => {
    const { device, sent } = fakeAgent({
      clipboard_get: () => ({ text: "日本", length: 5 }),
      clipboard_set: () => ({}),
    })
    const run = runOf(session(device))
    expect(await execute(toolNamed("clipboard_get"), { limit: 2 }, run)).toMatchObject({
      text: "日本",
      data: { length: 5, truncated: true },
    })
    await execute(toolNamed("clipboard_get"), {}, run)
    const text = "語".repeat(100_000)
    expect((await execute(toolNamed("clipboard_set"), { text }, run)).data).toEqual({
      length: 100_000,
    })
    expect(sent().map(({ params }) => params)).toEqual([{ limit: 2 }, { limit: 20_000 }, { text }])
    await expect(execute(toolNamed("clipboard_set"), { text: `${text}x` }, run)).rejects.toThrow(
      /at most 100000/,
    )
    for (const limit of [0, 20_001]) {
      await expect(execute(toolNamed("clipboard_get"), { limit }, run)).rejects.toThrow(/limit/)
    }
    expect(sent()).toHaveLength(3)
  })

  it("passes on that the clipboard is sensitive, without what it holds", async () => {
    const { device } = fakeAgent({
      clipboard_get: new AgentCallError("clipboard_sensitive", "marked as sensitive"),
    })
    await expect(execute(toolNamed("clipboard_get"), {}, runOf(session(device)))).rejects.toThrow(
      "clipboard_sensitive: marked as sensitive",
    )
  })

  it("refuses no keys and too many keys", async () => {
    const { device, sent } = fakeAgent({})
    const run = runOf(session(device))
    for (const keys of [[], Array.from({ length: 33 }, () => "back")]) {
      await expect(execute(toolNamed("key"), { keys }, run)).rejects.toThrow(/1 to 32/)
    }
    expect(sent()).toEqual([])
  })

  it("opens an app", async () => {
    const { device, sent } = fakeAgent({ launch: () => ({ component: "com.x/.Main", ...HERE }) })
    const run = runOf(session(device))
    const result = await execute(toolNamed("launch"), { package: "com.x" }, run)
    expect(result.data).toEqual({ component: "com.x/.Main", ...HERE })
    expect(sent()).toEqual([{ method: "launch", params: { package: "com.x" } }])
  })

  it("installs an APK of the workspace, and nothing else", async () => {
    const changed = [{ package: "org.new", version_code: 42 }]
    const { device, sent } = fakeAgent({ install: () => ({ changed }) })
    const run = runOf(session(device))
    const result = await execute(toolNamed("install"), { path: "apps/a.apk" }, run)
    expect(result).toEqual({ text: "Installed org.new (version code 42).", data: { changed } })
    expect(sent()).toEqual([
      { method: "install", params: { path: "/home/bot/workspace/apps/a.apk" } },
    ])
    for (const path of ["../a.apk", "/etc/a.apk", "a.zip"]) {
      await expect(execute(toolNamed("install"), { path }, run)).rejects.toThrow(/\.apk file/)
    }
  })

  it("says when the same version was already there", async () => {
    const { device } = fakeAgent({ install: () => ({ changed: [] }) })
    const run = runOf(session(device))
    const result = await execute(toolNamed("install"), { path: "a.apk" }, run)
    expect(result.text).toMatch(/same version/)
  })
})

describe("the agent's answers", () => {
  it("are refused when they are not what the protocol says", async () => {
    const { device } = fakeAgent({ input: () => ({ foreground: { package: 5 } }) })
    await expect(
      execute(toolNamed("key"), { keys: ["back"] }, runOf(session(device))),
    ).rejects.toThrow(
      /the android agent answered something unexpected: input\.foreground\.package.*may have taken effect/,
    )
  })
})

describe("while a person operates Android", () => {
  const OPERATING = [
    ["tap", { x: 1, y: 1 }],
    ["swipe", { from_x: 1, from_y: 9, to_x: 1, to_y: 1 }],
    ["type", { text: "a" }],
    ["key", { keys: ["back"] }],
    ["clipboard_set", { text: "a" }],
    ["launch", { package: "com.x" }],
    ["install", { path: "a.apk" }],
  ] as const

  it("lets the bot look, but not operate", async () => {
    const control = androidControl()
    control.take("b1", Symbol("viewer"))
    const { device, sent } = fakeAgent({
      tree: () => ({ snapshot: 1, nodes: 0, tree: "" }),
      status: () => ({ state: "running" }),
      clipboard_get: () => ({ text: "", length: 0 }),
    })
    const run = runOf(session(device))
    for (const [name, args] of OPERATING) {
      await expect(execute(toolNamed(name, undefined, control), args, run)).rejects.toThrow(
        /^USER_IN_CONTROL: a person is operating the bot's Android now/,
      )
    }
    expect(sent()).toEqual([])
    await execute(toolNamed("tree", undefined, control), {}, run)
    await execute(toolNamed("status", undefined, control), {}, run)
    await execute(toolNamed("clipboard_get", undefined, control), {}, run)
    expect(sent().map((call) => call.method)).toEqual(["tree", "status", "clipboard_get"])
  })

  it("says why a call that ran at the takeover ended", async () => {
    const stopped = new AgentCallError("interrupted", "stopped")
    const { device } = fakeAgent({ input: stopped, tree: stopped })
    const run = runOf(session(device))
    await expect(execute(toolNamed("key"), { keys: ["back"] }, run)).rejects.toThrow(
      /^USER_IN_CONTROL: .*part of it may have been done/,
    )
    await expect(execute(toolNamed("tree"), {}, run)).rejects.toThrow(/^interrupted: .*again/)
  })

  it("tells the bot once, on its next result, to look again", async () => {
    const control = androidControl()
    const viewer = Symbol("viewer")
    control.take("b1", viewer)
    control.release("b1", viewer, "viewer-left")
    const { device } = fakeAgent({ input: () => HERE })
    const run = runOf(session(device))
    const key = () => execute(toolNamed("key", undefined, control), { keys: ["back"] }, run)
    expect((await key()).text).toMatch(/a person operated .*may not have finished.*android_tree/)
    expect((await key()).text).toBeUndefined()
  })
})

describe("asking a person to take over", () => {
  it("starts Android first, waits, and tells how it ended", async () => {
    const control = androidControl()
    const order: string[] = []
    control.subscribe((_bot, change) => order.push(change.kind))
    const { device } = fakeAgent({
      start: () => {
        order.push("start")
        return RUNNING
      },
    })
    const tool = toolNamed("request_handoff", undefined, control)
    const asked = execute(tool, { reason: "log in" }, runOf(session(device)))
    await vi.waitFor(() => expect(order).toEqual(["start", "requested"]))
    const viewer = Symbol("viewer")
    control.take("b1", viewer)
    control.release("b1", viewer, "handed-back")
    const result = await asked
    expect(result.data).toEqual({ outcome: "returned" })
    expect(result.text).toMatch(/handed Android back/)
  })

  it("says when the time ran out, and whether the person still operates", async () => {
    for (const taken of [false, true]) {
      const control = androidControl()
      const time = new AbortController()
      const { device } = fakeAgent({})
      const tool = toolNamed("request_handoff", undefined, control, () => time.signal)
      const asked = execute(tool, { reason: "log in" }, runOf(session(device)))
      await vi.waitFor(() => expect(control.view("b1").request).toBeDefined())
      if (taken) control.take("b1", Symbol("viewer"))
      time.abort()
      const { text, data } = await asked
      expect(data).toEqual({ outcome: "timed-out" })
      expect(text).toContain("android_request_handoff")
      if (taken) expect(text).toMatch(/still operates Android.*USER_IN_CONTROL/)
      else expect(text).toMatch(/^Nobody took over/)
      expect(control.view("b1").request).toBeUndefined()
    }
  })

  it("asks nobody when Android does not start, or without a reason", async () => {
    const control = androidControl()
    const { device } = fakeAgent({ start: new Error("no KVM") })
    const tool = toolNamed("request_handoff", undefined, control)
    const run = runOf(session(device))
    await expect(execute(tool, { reason: "log in" }, run)).rejects.toThrow("no KVM")
    const idle = fakeAgent({})
    const working = runOf(session(idle.device))
    await expect(execute(tool, { reason: " " }, working)).rejects.toThrow(/reason/)
    expect(idle.calls).toEqual([])
    expect(control.view("b1").request).toBeUndefined()
  })
})
