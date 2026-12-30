import { describe, expect, it } from "vitest"
import { AgentCallError } from "../../src/vm-agent"
import { png } from "../vm-agent/png"
import { execute, fakeAgent, HERE, RUNNING, runOf, session, toolNamed } from "./support"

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
      input: new AgentCallError("unsupported_text", "only printable ASCII"),
    })
    const run = runOf(session(device))
    await expect(execute(toolNamed("type"), { text: "日本" }, run)).rejects.toThrow(
      "unsupported_text: only printable ASCII",
    )
    await expect(execute(toolNamed("type"), { text: "" }, run)).rejects.toThrow(/1 to 4000/)
    await expect(execute(toolNamed("type"), { text: "\n".repeat(51) }, run)).rejects.toThrow(
      /at most 50 line breaks/,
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
