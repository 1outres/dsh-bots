import { describe, expect, it, vi } from "vitest"
import { createStore } from "../src/client/observable"
import type { BotsState } from "../src/client/session-classification"
import type { ClientContext } from "../src/client/types"
import { wireNotifyMute } from "../src/client/wiring/notify"
import { wireHostNotifyMute } from "../src/host/notify-mute"
import type { BotsSnapshot, BotView } from "../src/shared/bots"
import {
  BOT_MUTED_NOTICE_KINDS,
  type NotifyMuteFace,
  type NotifyMuteRule,
} from "../src/shared/notify-mute"

const bot: BotView = {
  id: "a",
  name: "a",
  avatar: { kind: "character", character: "capsule", color: "#6366F1" },
  mainSessionId: "m1",
  mainStartedAt: 0,
  timezone: "UTC",
  busyDelivery: "steer",
  sessionIds: ["s1"],
  formerMainIds: [],
  toolExecution: "native",
  createdAt: 0,
}

const EMPTY: BotsSnapshot = { bots: [], pending: [], preparingSessionIds: [] }

function fakeContext(service: NotifyMuteFace | undefined) {
  const effects: { label: string | undefined; cleanup: (() => void) | undefined }[] = []
  const injections: (readonly string[])[] = []
  const scope = {
    effect(effect: () => (() => void) | undefined, label?: string) {
      effects.push({ label, cleanup: effect() })
    },
  }
  const ctx = {
    inject(deps: readonly string[], callback: (child: unknown) => void) {
      injections.push(deps)
      if (service !== undefined) callback({ ...scope, notifyMute: service })
    },
  }
  return { ctx, effects, injections }
}

function fakeService() {
  const off = vi.fn()
  const mute = vi.fn((_rule: NotifyMuteRule) => off)
  return { off, mute, service: { mute } }
}

describe("BOT_MUTED_NOTICE_KINDS", () => {
  it("keeps approval prompts and mutes the rest", () => {
    expect(BOT_MUTED_NOTICE_KINDS).toEqual(["question", "plan-review", "completion"])
  })
})

describe("wireNotifyMute", () => {
  it("mutes the bot sessions in the browser through a scope effect", () => {
    const { off, mute, service } = fakeService()
    const fake = fakeContext(service)
    const bots = createStore<BotsState>({ status: "loading" })
    wireNotifyMute(fake.ctx as unknown as ClientContext, bots)

    expect(fake.injections).toEqual([["notifyMute"]])
    expect(fake.effects).toEqual([
      { label: "bot-core: mute bot session notifications", cleanup: off },
    ])
    const rule = mute.mock.calls[0]?.[0]
    if (rule === undefined) throw new Error("mute was not called")
    expect(rule.kinds).toEqual(BOT_MUTED_NOTICE_KINDS)
    expect(rule.sessions.getSnapshot().size).toBe(0)

    bots.set({ status: "ready", snapshot: { ...EMPTY, bots: [bot] } })

    expect([...rule.sessions.getSnapshot()].sort()).toEqual(["m1", "s1"])
  })

  it("does nothing without the notify service", () => {
    const fake = fakeContext(undefined)
    wireNotifyMute(
      fake.ctx as unknown as ClientContext,
      createStore<BotsState>({ status: "loading" }),
    )

    expect(fake.injections).toEqual([["notifyMute"]])
    expect(fake.effects).toEqual([])
  })
})

describe("wireHostNotifyMute", () => {
  it("mutes the listed and pending bot sessions on the Host", () => {
    const { off, mute, service } = fakeService()
    const fake = fakeContext(service)
    let snapshot: BotsSnapshot = EMPTY
    wireHostNotifyMute(fake.ctx, { snapshot: () => snapshot })

    expect(fake.injections).toEqual([["notifyMute"]])
    expect(fake.effects).toEqual([
      { label: "bot-core: mute bot session notifications", cleanup: off },
    ])
    const rule = mute.mock.calls[0]?.[0]
    if (rule === undefined) throw new Error("mute was not called")
    expect(rule.kinds).toEqual(BOT_MUTED_NOTICE_KINDS)
    expect(rule.sessions.getSnapshot().size).toBe(0)

    snapshot = {
      ...EMPTY,
      bots: [bot],
      pending: [
        {
          id: "b",
          name: "b",
          avatar: bot.avatar,
          operation: { kind: "create", phase: "queued" },
          startedAt: 0,
          sessionIds: ["c1"],
          createdAt: 0,
        },
      ],
    }

    expect([...rule.sessions.getSnapshot()].sort()).toEqual(["c1", "m1", "s1"])
  })

  it("does nothing without the notify service", () => {
    const fake = fakeContext(undefined)
    wireHostNotifyMute(fake.ctx, { snapshot: () => EMPTY })

    expect(fake.injections).toEqual([["notifyMute"]])
    expect(fake.effects).toEqual([])
  })
})
