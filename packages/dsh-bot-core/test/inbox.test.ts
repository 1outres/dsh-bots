import { describe, expect, it, vi } from "vitest"
import type { InboxVisibilityFace, SessionIdsSource } from "../src/client/dsh/inbox"
import { createStore } from "../src/client/observable"
import type { BotsState } from "../src/client/session-classification"
import type { ClientContext } from "../src/client/types"
import { wireInbox } from "../src/client/wiring/inbox"
import type { BotView } from "../src/shared/bots"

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

function fakeContext(service: InboxVisibilityFace | undefined) {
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
      if (service !== undefined) callback({ ...scope, inboxVisibility: service })
    },
  } as unknown as ClientContext
  return { ctx, effects, injections }
}

describe("wireInbox", () => {
  it("registers the bot sessions with the inbox through a scope effect", () => {
    const off = vi.fn()
    const hide = vi.fn((_source: SessionIdsSource) => off)
    const fake = fakeContext({ hide })
    const bots = createStore<BotsState>({ status: "loading" })
    wireInbox(fake.ctx, bots)

    expect(fake.injections).toEqual([["inboxVisibility"]])
    expect(hide).toHaveBeenCalledTimes(1)
    expect(fake.effects).toEqual([
      { label: "bot-core: hide bot sessions from the inbox", cleanup: off },
    ])

    const source = hide.mock.calls[0]?.[0]
    if (source === undefined) throw new Error("hide was not called")
    expect(source.getSnapshot().size).toBe(0)
    const listener = vi.fn()
    source.subscribe(listener)
    bots.set({
      status: "ready",
      snapshot: { bots: [bot], pending: [], preparingSessionIds: [] },
    })
    expect(listener).toHaveBeenCalledTimes(1)
    expect([...source.getSnapshot()].sort()).toEqual(["m1", "s1"])
    expect(off).not.toHaveBeenCalled()
  })

  it("does nothing without the inbox service", () => {
    const fake = fakeContext(undefined)
    wireInbox(fake.ctx, createStore<BotsState>({ status: "loading" }))
    expect(fake.injections).toEqual([["inboxVisibility"]])
    expect(fake.effects).toEqual([])
  })
})
