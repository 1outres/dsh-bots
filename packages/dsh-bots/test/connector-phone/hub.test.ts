import type { Bot } from "@loutres/dsh-bot-core"
import type { PendingCall, TargetSurfaceView } from "@loutres/dsh-connectors/contract"
import { afterEach, describe, expect, it, vi } from "vitest"
import { connectorHubFixture } from "../../../dsh-bot-core/test/support/connector-hub"
import { phoneBots } from "../../src/connector-phone/host/bots"
import { createPhoneConnector } from "../../src/connector-phone/host/connector"
import { PhoneDesk } from "../../src/connector-phone/host/desk"
import { openPoolStore } from "../../src/connector-phone/host/pool/store"
import { phoneRoutes } from "../../src/connector-phone/host/route"
import { recordingEnvironment } from "../connector-android/support"
import { FakePhone, fakeExits, P1, phoneControl, signal, sync } from "./support"

const TARGET = { kind: "bot", id: "b1" } as const

describe("the phone connector on the real connector platform", () => {
  const cleanups: (() => unknown)[] = []
  afterEach(async () => {
    for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
  })

  async function platform(exits = fakeExits()) {
    const { hub, dispose } = await connectorHubFixture()
    cleanups.push(dispose)
    const asked: PendingCall[] = []
    const kind = hub.registerTargetKind({
      id: "bot",
      name: { en: "Bot" },
      ownsScope: true,
      surface: { kind: "self" },
      approval: {
        kind: "deferred",
        broker: {
          async submit(call) {
            asked.push(call)
            return { kind: "pending", message: "the owner is asked" }
          },
        },
      },
      sessionClasses: [{ id: "bot", label: { en: "Bot" } }],
      list: () => [{ ...TARGET, title: "Ada" }],
      subscribe: () => () => {},
      capabilities: () => ({
        keys: ["bot.environment"],
        open: () => recordingEnvironment(() => ({})).environment as never,
      }),
      generation: () => "g1",
    })
    const phone = new FakePhone(P1.ssid)
    const bot = { bots: () => [{ id: "b1", name: "Ada" }], botIds: () => ["b1"] }
    let stored: unknown
    const desk = new PhoneDesk({
      inventory: [P1],
      store: openPoolStore(
        {
          get: () => stored as never,
          async put(_key, value) {
            stored = value
          },
        },
        { now: () => 1, newMark: () => "abcd-1" },
      ),
      connections: {
        of: () => ({ device: phone.device, epoch: "p1#1", stop: () => phone.stop() }),
      },
      bots: phoneBots(bot as unknown as Bot, hub),
      routes: phoneRoutes(exits.phones),
      warn: () => {},
    })
    cleanups.push(() => desk.close(AbortSignal.timeout(1_000)))
    cleanups.push(hub.entries.subscribe(() => desk.enforce()))
    hub.registerConnector(
      createPhoneConnector({
        desk,
        icon: { kind: "builtin", name: "phone" },
        deadline: (ms) => AbortSignal.timeout(ms),
        clock: { now: () => 0, later: () => () => {} },
        control: phoneControl(),
        withTemporaryApk: (_data, use) => use("/tmp/app.apk"),
      }),
    )
    await sync(desk)
    const added = await hub.entries.add({
      source: { id: "catalog", input: { connector: "phone" } },
      scope: { kind: "global" },
      base: { accounts: [], settings: {}, permissions: {} },
      initially: { bot: false },
    })
    if (!added.ok) throw new Error(JSON.stringify(added.refusal))
    const switchTo = async (enabled: boolean) => {
      const change = await hub.entries.setOverride(TARGET, added.entry.id, { enabled })
      if (!change.ok) throw new Error(JSON.stringify(change.refusal))
    }
    const turn = async (enabled: boolean) => {
      await switchTo(enabled)
      await sync(desk)
    }
    const surface: TargetSurfaceView = kind.surface(TARGET)
    const call = (toolName: string, args: object = {}) =>
      surface.call({
        sessionId: "s1",
        sessionClass: "bot",
        toolName,
        args: args as never,
        signal: signal(),
      })
    return { hub, kind, surface, asked, phone, desk, turn, switchTo, call }
  }

  it("goes from off, through the owner's approval, to a phone that works", async () => {
    const { hub, kind, surface, asked, phone, desk, turn, switchTo, call } = await platform()
    expect(hub.panels.list(TARGET)).toEqual([])
    await turn(true)
    expect(surface.tools("bot").map((tool) => tool.name)).toContain("phone_request")
    expect(hub.panels.list(TARGET)).toMatchObject([
      { connector: "phone", streams: ["screen", "pool"], status: { text: { en: "No phone" } } },
    ])
    await desk.act("b1", { type: "ready", phoneId: "p1" })

    expect(await call("phone_request", { reason: "sign in" })).toMatchObject({ kind: "pending" })
    expect(desk.phoneOf("b1")).toBeUndefined()
    const [pending] = asked
    if (pending === undefined) throw new Error("the owner was not asked")
    expect(pending.preview.fields).toEqual([
      { label: "Reason", value: "sign in" },
      { label: "Free phones", value: "1" },
    ])
    const approved = await kind.runApproved({
      token: pending.token,
      decision: { kind: "approve", at: 2 },
      signal: signal(),
    })
    expect(approved).toMatchObject({ kind: "result" })
    expect(desk.phoneOf("b1")?.stage).toBe("leased")

    expect(await call("phone_key", { keys: ["home"] })).toMatchObject({
      kind: "refused",
      reason: expect.stringContaining("VLAN 41"),
    })
    await desk.act("b1", { type: "route", phoneId: "p1" })
    expect(await call("phone_key", { keys: ["home"] })).toMatchObject({ kind: "result" })
    expect(phone.airplane).toBe(false)
    expect(await call("phone_request", { reason: "one more" })).toMatchObject({ kind: "refused" })
    expect(asked).toHaveLength(1)

    await switchTo(false)
    await vi.waitFor(() => expect(phone.airplane).toBe(true))
    expect(desk.phoneOf("b1")?.stage).toBe("leased")
    expect(surface.tools("bot")).toEqual([])
  })

  it("asks the owner to trust a bot with a VPN exit before it approves", async () => {
    const exits = fakeExits()
    const { asked, desk, turn, call } = await platform(exits)
    await turn(true)
    await desk.act("b1", { type: "ready", phoneId: "p1" })
    exits.onExit.add("b1")
    await call("phone_request", { reason: "sign in" })
    expect(asked[0]?.preview.fields).toContainEqual({
      label: "Warning",
      value: expect.stringContaining("only to a bot you trust"),
    })
  })

  it("does not lend twice when the owner assigned a phone before approving the request", async () => {
    const { kind, asked, desk, turn, call } = await platform()
    await turn(true)
    await desk.act("b1", { type: "ready", phoneId: "p1" })
    await call("phone_request", { reason: "sign in" })
    await desk.act("b1", { type: "assign", phoneId: "p1" })
    const token = asked[0]?.token
    if (token === undefined) throw new Error("the owner was not asked")
    expect(
      await kind.runApproved({ token, decision: { kind: "approve", at: 2 }, signal: signal() }),
    ).toMatchObject({ kind: "refused", reason: expect.stringContaining("already has a phone") })
  })
})
