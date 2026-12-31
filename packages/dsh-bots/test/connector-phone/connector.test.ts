import type { ConnectorJson, ConnectorRun } from "@loutres/dsh-connectors/contract"
import { describe, expect, it, vi } from "vitest"
import type { DeviceSession } from "../../src/android-device"
import type { ScreenDown, ScreenUp } from "../../src/android-device/screen/contract"
import { createPhoneConnector } from "../../src/connector-phone/host/connector"
import { AgentCallError } from "../../src/vm-agent"
import { recordingEnvironment } from "../connector-android/support"
import { fakeDesk, phoneControl, sync } from "./support"

const TOOLS = [
  "clipboard_get",
  "clipboard_set",
  "find",
  "install",
  "key",
  "launch",
  "release",
  "request",
  "request_handoff",
  "screenshot",
  "status",
  "swipe",
  "tap",
  "tree",
  "type",
]
const APK = new Uint8Array([0x50, 0x4b, 3, 4])

async function connected(botId = "b1") {
  const world = fakeDesk()
  const desk = world.start()
  await sync(desk)
  const reads: unknown[] = []
  const temporary: Uint8Array[] = []
  const control = phoneControl()
  const connector = createPhoneConnector({
    desk,
    icon: { kind: "builtin", name: "phone" },
    deadline: (ms) => AbortSignal.timeout(ms),
    clock: { now: () => 0, later: () => () => {} },
    control,
    async withTemporaryApk(data, use) {
      temporary.push(data)
      return use("/tmp/x/app.apk")
    },
  })
  const { environment } = recordingEnvironment(() => ({}))
  const context = {
    target: { kind: "bot", id: botId, title: "Ada" },
    settings: {},
    signal: new AbortController().signal,
    capability: () => ({
      ...environment,
      async readFile(path: string, options: unknown) {
        reads.push([path, options])
        return APK
      },
    }),
  }
  const attachment = await connector.attachment?.open(context as never)
  const run = {
    ...context,
    trigger: { kind: "call" },
    attachment: attachment?.value,
  } as unknown as ConnectorRun<unknown, DeviceSession>
  const toolOf = (name: string) => {
    const tool = connector.tools.find((entry) => entry.name === name)
    if (tool === undefined) throw new Error(`no tool ${name}`)
    return tool
  }
  const call = (name: string, args: ConnectorJson = {}) => toolOf(name).execute(args as never, run)
  const callWith = (name: string, other: typeof run) => toolOf(name).execute({} as never, other)
  const lend = async () => {
    await desk.act("b1", { type: "ready", phoneId: "p1" })
    await call("request", { reason: "sign in" })
    await desk.act("b1", { type: "route", phoneId: "p1" })
  }
  return { ...world, desk, control, connector, call, callWith, toolOf, run, reads, temporary, lend }
}

describe("the phone connector", () => {
  it("has the android tools and three of its own; asking for a phone needs the owner", async () => {
    const { connector } = await connected()
    expect(connector.id).toBe("phone")
    expect(connector.tools.map((tool) => tool.name).sort()).toEqual(TOOLS)
    const asks = connector.tools.filter((tool) => tool.permission.default !== "allow")
    expect(asks.map((tool) => [tool.name, tool.permission.default])).toEqual([
      ["request", "ask"],
      ["clipboard_get", "ask"],
      ["install", "ask"],
    ])
    expect(connector.preparation).toBeUndefined()
    expect(connector.requires?.targetKinds).toEqual(["bot"])
  })

  it("never names an android tool, nor takes the name of a phone", async () => {
    const { connector } = await connected()
    const said = JSON.stringify(connector.tools)
    expect(said).toContain("phone_screenshot")
    expect(said).not.toContain("android_")
    for (const tool of connector.tools) {
      expect(Object.keys(tool.parameters ?? {})).not.toContain("phone")
    }
  })
})

describe("asking for a phone", () => {
  it("is refused before the owner is asked when it makes no sense", async () => {
    const { toolOf, run, lend, desk } = await connected()
    const request = toolOf("request")
    await expect(request.snapshot?.({ reason: "x" } as never, run)).resolves.toEqual({
      free: 0,
      exit: false,
    })
    await lend()
    await expect(request.snapshot?.({ reason: "x" } as never, run)).rejects.toThrow(/already has/)
    expect(await request.recheck?.({ reason: "x" } as never, run)).toMatchObject({ proceed: false })
    await desk.act("b1", { type: "release", phoneId: "p1" })
    expect(await request.recheck?.({ reason: "x" } as never, run)).toEqual({ proceed: true })
  })

  it("tells the bot that it got a phone or waits for one", async () => {
    const { call, desk } = await connected()
    expect((await call("request", { reason: "x" })).text).toMatch(/wait.*phone_status/s)
    expect((await call("status")).data).toMatchObject({ assignment: "waiting" })
    await desk.act("b1", { type: "ready", phoneId: "p1" })
    expect((await call("status")).data).toMatchObject({
      assignment: "assigned",
      usable: false,
      problem: expect.stringContaining("VLAN 41"),
    })
  })
})

describe("the tools", () => {
  it("say how to get a phone while the bot has none", async () => {
    const { call } = await connected()
    expect((await call("status")).data).toEqual({ assignment: "none" })
    await expect(call("key", { keys: ["home"] })).rejects.toThrow(/phone_request/)
    await expect(call("release")).rejects.toThrow(/phone_request/)
  })

  it("read the state without touching a call that runs", async () => {
    const { call, callWith, lend, phoneOf, run } = await connected()
    await lend()
    const typing = call("type", { text: "long" })
    await vi.waitFor(() => expect(phoneOf().finishInput).toBeDefined())
    expect((await call("status")).data).toMatchObject({ usable: true, in_use: true })
    const gone = new AbortController()
    gone.abort(new Error("cancelled"))
    await callWith("status", { ...run, signal: gone.signal }).catch(() => undefined)
    expect(phoneOf().stops).toBe(0)
    phoneOf().finishInput?.()
    await typing
  })

  it("name the bot's own tools in the errors of the agent", async () => {
    const { call, lend, phoneOf } = await connected()
    await lend()
    phoneOf().device.launch = async () => {
      throw new AgentCallError("stale_element", "look again with {tree} or {find}")
    }
    await expect(call("launch", { package: "com.x" })).rejects.toThrow(
      "stale_element: look again with phone_tree or phone_find",
    )
  })

  it("read the clipboard only for the owner's yes, and never while a person operates", async () => {
    const { call, lend, toolOf, run, control, phoneOf } = await connected()
    const tool = toolOf("clipboard_get")
    expect(tool.description).toContain("owner")
    await expect(tool.snapshot?.({} as never, run)).rejects.toThrow()
    await lend()
    await tool.snapshot?.({} as never, run)
    expect(tool.preview({} as never, undefined).title).toMatch(/real phone/)
    const viewer = Symbol("viewer")
    control.take("b1", viewer)
    await expect(tool.snapshot?.({} as never, run)).rejects.toThrow(/USER_IN_CONTROL/)
    await expect(call("clipboard_get")).rejects.toThrow(/USER_IN_CONTROL/)
    control.release("b1", viewer, "handed-back")
    phoneOf().duringNetwork = async () => {
      control.take("b1", viewer)
    }
    await expect(call("clipboard_get")).rejects.toThrow(/USER_IN_CONTROL/)
    expect(phoneOf().clipboardReads).toBe(0)
  })

  it("operate the bot's phone", async () => {
    const { call, lend, phoneOf } = await connected()
    await lend()
    expect((await call("status")).data).toMatchObject({
      assignment: "assigned",
      usable: true,
      model: "Nothing Phone (3a) Lite",
      battery: 80,
      device: { state: "running", android: "16" },
    })
    expect((await call("clipboard_get")).text).toBe("held")
    await call("clipboard_set", { text: "new" })
    expect((await call("clipboard_get")).text).toBe("new")
    const result = await call("key", { keys: ["home"] })
    expect(result.text).toBeUndefined()
    expect(phoneOf().calls).toContain("input")
  })

  it("forget screenshots and say so when the connection to the phone is a new one", async () => {
    const { call, lend, phoneOf, run } = await connected()
    await lend()
    await call("key", { keys: ["home"] })
    const size = { width: 1080, height: 2400 }
    run.attachment.frames.remember({ screen: size, region: { x: 0, y: 0, ...size }, model: size })
    phoneOf().epoch = 2
    expect((await call("key", { keys: ["home"] })).text).toMatch(/earlier element ids/)
    await expect(call("tap", { x: 1, y: 1 })).rejects.toThrow(/phone_screenshot/)
  })

  it("carry an .apk from the bot's VM to the phone", async () => {
    const { call, lend, reads, temporary, phoneOf } = await connected()
    await lend()
    await call("install", { path: "app.apk" })
    expect(reads).toEqual([
      ["/home/bot/workspace/app.apk", expect.objectContaining({ maxBytes: 256 << 20 })],
    ])
    expect(temporary).toEqual([APK])
    expect(phoneOf().calls).toContain("install /tmp/x/app.apk")
    await expect(call("install", { path: "../x.apk" })).rejects.toThrow(/\.apk file/)
  })

  it("do not ask the owner about an app while the bot cannot use a phone", async () => {
    const { toolOf, run, reads } = await connected()
    const asked = toolOf("install").snapshot?.({ path: "app.apk" } as never, run)
    await expect(asked).rejects.toThrow(/phone_request/)
    expect(reads).toEqual([])
  })

  it("install only the .apk the owner approved", async () => {
    const { lend, toolOf, run, phoneOf } = await connected()
    await lend()
    const install = toolOf("install")
    const args = { path: "app.apk" } as never
    const snapshot = await install.snapshot?.(args, run)
    expect(install.preview(args, snapshot).fields).toContainEqual({
      label: "SHA-256",
      value: snapshot,
    })
    const approved = (seen: unknown) =>
      ({ ...run, trigger: { kind: "approval", approvedAt: 1, snapshot: seen } }) as typeof run
    await expect(install.execute(args, approved("other"))).rejects.toThrow(/changed after/)
    expect(phoneOf().calls).not.toContain("install /tmp/x/app.apk")
    await install.execute(args, approved(snapshot))
    expect(phoneOf().calls).toContain("install /tmp/x/app.apk")
  })

  it("give the phone back with its data", async () => {
    const { call, lend, desk, phoneOf } = await connected()
    await lend()
    expect((await call("release")).text).toMatch(/data/)
    expect(desk.view().phones[0]?.stage).toBe("kept")
    expect(phoneOf().airplane).toBe(true)
    expect((await call("status")).data).toMatchObject({ assignment: "released" })
  })
})

describe("a person who takes the phone over", () => {
  type World = Awaited<ReturnType<typeof connected>>
  async function watched(world: World) {
    const stream = world.connector.panel?.streams.find((entry) => entry.name === "screen")
    const closing = new AbortController()
    const items: ScreenDown[] = []
    const queue: ScreenUp[] = []
    let wake: () => void = () => {}
    async function* uplink() {
      while (!closing.signal.aborted) {
        const item = queue.shift()
        if (item !== undefined) yield item
        else
          await new Promise<void>((resolve) => {
            wake = resolve
          })
      }
    }
    const down = stream?.open({ ...world.run, uplink: uplink(), signal: closing.signal } as never)
    const reading = (async () => {
      for await (const item of down ?? []) items.push(item as ScreenDown)
    })()
    return {
      items,
      send(item: ScreenUp) {
        queue.push(item)
        wake()
      },
      holder: () => {
        const last = items.filter((item) => item.type === "control").at(-1)
        return last?.type === "control" ? last.holder : undefined
      },
      async close() {
        closing.abort()
        wake()
        await reading
      },
    }
  }
  const TAP = {
    type: "tap",
    x: 1,
    y: 1,
    durationMs: null,
    picture: { width: 480, height: 1067, screen: { width: 1080, height: 2400 } },
  } as const

  it("ends the bot's typing, operates, and gives the phone back when the panel closes", async () => {
    const world = await connected()
    const { call, lend, phoneOf, connector } = world
    await lend()
    const typing = call("type", { text: "long" })
    typing.catch(() => undefined)
    await vi.waitFor(() => expect(phoneOf().finishInput).toBeDefined())
    const panel = await watched(world)
    panel.send({ type: "take" })
    await vi.waitFor(() => expect(panel.holder()).toBe("self"))
    await expect(typing).rejects.toThrow(/^USER_IN_CONTROL/)
    expect(phoneOf().interrupts).toBe(1)
    expect(connector.status?.read({ kind: "bot", id: "b1" })).toMatchObject({
      operatedBy: "person",
    })
    await expect(call("key", { keys: ["back"] })).rejects.toThrow(/^USER_IN_CONTROL/)
    await expect(call("release")).rejects.toThrow(/^USER_IN_CONTROL/)
    const before = phoneOf().calls.filter((made) => made === "input").length
    panel.send(TAP)
    await vi.waitFor(() =>
      expect(phoneOf().calls.filter((made) => made === "input")).toHaveLength(before + 1),
    )
    await panel.close()
    expect((await call("key", { keys: ["back"] })).text).toMatch(/a person operated/)
    expect(phoneOf().stops).toBe(0)
  })

  it("keeps out a bot's call that was waiting for the check of the network", async () => {
    const world = await connected()
    const { call, lend, phoneOf, control } = world
    await lend()
    await call("key", { keys: ["back"] })
    const calls = phoneOf().calls.length
    phoneOf().duringNetwork = async () => {
      if (control.view("b1").controller === "agent") control.take("b1", Symbol("viewer"))
    }
    await expect(call("key", { keys: ["back"] })).rejects.toThrow(/^USER_IN_CONTROL/)
    expect(phoneOf().calls).toHaveLength(calls)
  })

  it("forgets the bot's screenshot once the person hands back", async () => {
    const { call, lend, control, run } = await connected()
    await lend()
    await call("key", { keys: ["back"] })
    const size = { width: 1080, height: 2400 }
    run.attachment.frames.remember({ screen: size, region: { x: 0, y: 0, ...size }, model: size })
    const viewer = Symbol("viewer")
    control.take("b1", viewer)
    control.release("b1", viewer, "handed-back")
    await expect(call("tap", { x: 1, y: 1 })).rejects.toThrow(/SCREENSHOT_REQUIRED/)
  })

  it("is refused without a usable phone, and so is the bot's request", async () => {
    const world = await connected()
    const panel = await watched(world)
    panel.send({ type: "take" })
    await vi.waitFor(() =>
      expect(panel.items).toContainEqual(
        expect.objectContaining({ type: "refused", code: "take_failed" }),
      ),
    )
    expect(panel.holder()).toBe("agent")
    await expect(world.call("request_handoff", { reason: "log in" })).rejects.toThrow(
      /phone_request/,
    )
    expect(world.control.view("b1").request).toBeUndefined()
    await panel.close()
  })
})

describe("the panel", () => {
  async function opened() {
    const world = await connected()
    const stream = world.connector.panel?.streams.find((entry) => entry.name === "pool")
    const closing = new AbortController()
    const items: unknown[] = []
    let send: (item: unknown) => void = () => {}
    async function* uplink() {
      while (!closing.signal.aborted) {
        yield await new Promise<unknown>((resolve) => {
          send = resolve
        })
      }
    }
    const down = stream?.open({
      target: { kind: "bot", id: "b1", title: "Ada" },
      uplink: uplink(),
      signal: closing.signal,
    } as never)
    const reading = (async () => {
      for await (const item of down ?? []) items.push(item)
    })()
    const settled = () => new Promise((resolve) => setTimeout(resolve, 5))
    await settled()
    return { ...world, items, settled, reading, closing, send: (item: unknown) => send(item) }
  }

  it("shows the pool, follows it and carries the owner's commands", async () => {
    const { items, send, settled, closing, reading } = await opened()
    expect(items).toEqual([
      {
        type: "pool",
        botId: "b1",
        exit: false,
        pool: { phones: [expect.objectContaining({ stage: "setup" })], waiting: [] },
      },
    ])
    send({ type: "ready", phoneId: "p1" })
    await settled()
    expect(items.at(-1)).toEqual({ type: "done" })
    expect(items).toContainEqual(
      expect.objectContaining({
        pool: { phones: [expect.objectContaining({ stage: "free" })], waiting: [] },
      }),
    )
    send({ type: "release", phoneId: "p1" })
    await settled()
    expect(items.at(-1)).toEqual({ type: "failed", message: "no bot has this phone" })
    closing.abort()
    await reading
  })

  it("shows the screen of the bot's own phone, and says why there is none", async () => {
    const { connector, lend, run } = await connected()
    const stream = connector.panel?.streams.find((entry) => entry.name === "screen")
    const first = async () => {
      const closing = new AbortController()
      async function* uplink() {}
      const items = stream?.open({ ...run, uplink: uplink(), signal: closing.signal } as never)
      for await (const item of items ?? []) {
        if ((item as ScreenDown).type === "control") continue
        closing.abort()
        return item
      }
      return undefined
    }
    expect(await first()).toEqual({
      type: "absent",
      state: "blocked",
      reason: "unassigned",
      detail: null,
    })
    await lend()
    expect(await first()).toMatchObject({ type: "still", width: 480, takenAt: 0 })
  })

  it("tells the bot's state in one line", async () => {
    const { connector, desk, lend } = await connected()
    const read = () => connector.status?.read({ kind: "bot", id: "b1" })
    expect(read()?.text.en).toBe("No phone")
    await lend()
    expect(read()).toMatchObject({ tone: "neutral", text: { en: "Nothing Phone (3a) Lite" } })
    await desk.act("b1", { type: "break", phoneId: "p1" })
    expect(read()?.tone).toBe("warning")
  })
})
