import { describe, expect, it, vi } from "vitest"
import type {
  InboxGroupsFace,
  InboxGroupsSource,
  InboxVisibilityFace,
  SessionIdsSource,
} from "../src/client/dsh/inbox"
import { managedSessionGroups } from "../src/client/managed-groups"
import { createStore } from "../src/client/observable"
import type { BotsState } from "../src/client/session-classification"
import type { ClientContext } from "../src/client/types"
import { wireInbox } from "../src/client/wiring/inbox"
import type { BotView } from "../src/shared/bots"
import type { BotManagedSession, BotManagedSessionsSnapshot } from "../src/shared/managed-sessions"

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

const other: BotView = { ...bot, id: "b", name: "Bee", mainSessionId: "m2", sessionIds: [] }

function managed(
  botId: string,
  sessionId: string,
  target: BotManagedSession["target"] = { kind: "workspace", workspaceId: "w1" },
): BotManagedSession {
  return { botId, sessionId, target, answerer: "owner", origin: "main", since: 0 }
}

const t = (key: string, params?: Record<string, unknown>) =>
  params === undefined ? key : `${key}:${Object.values(params).join("|")}`

function ready(bots: readonly BotView[]): BotsState {
  return { status: "ready", snapshot: { bots, pending: [], preparingSessionIds: [] } }
}

interface Services {
  readonly inboxVisibility?: InboxVisibilityFace
  readonly inboxGroups?: InboxGroupsFace
}

function fakeContext(services: Services) {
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
      const [name] = deps
      const service = name === undefined ? undefined : services[name as keyof Services]
      if (service !== undefined) callback({ ...scope, [name as string]: service })
    },
  } as unknown as ClientContext
  return { ctx, effects, injections }
}

function sources() {
  return {
    bots: createStore<BotsState>({ status: "loading" }),
    managed: createStore<BotManagedSessionsSnapshot>({ sessions: [] }),
    t,
  }
}

describe("managedSessionGroups", () => {
  it("gathers the Workspace sessions each bot manages into one group per bot", () => {
    const deps = sources()
    const groups = managedSessionGroups(deps)
    expect(groups.getSnapshot()).toEqual([])
    deps.bots.set(ready([bot, other]))
    deps.managed.set({
      sessions: [
        managed("b", "w2"),
        managed("a", "w1"),
        managed("a", "own", { kind: "bot" }),
        managed("gone", "w3"),
        managed("a", "w4"),
      ],
    })
    expect(groups.getSnapshot()).toEqual([
      { id: "bot-core:a", label: "inbox.group:a", sessionIds: ["w1", "w4"] },
      { id: "bot-core:b", label: "inbox.group:Bee", sessionIds: ["w2"] },
    ])
  })

  it("leaves out a bot that manages no Workspace session", () => {
    const deps = sources()
    deps.bots.set(ready([bot, other]))
    deps.managed.set({ sessions: [managed("b", "w2")] })
    expect(
      managedSessionGroups(deps)
        .getSnapshot()
        .map((group) => group.id),
    ).toEqual(["bot-core:b"])
  })

  it("keeps the same list while the groups do not change", () => {
    const deps = sources()
    deps.bots.set(ready([bot]))
    deps.managed.set({ sessions: [managed("a", "w1")] })
    const groups = managedSessionGroups(deps)
    const listener = vi.fn()
    groups.subscribe(listener)
    const before = groups.getSnapshot()
    deps.managed.set({ sessions: [managed("a", "w1")] })
    expect(groups.getSnapshot()).toBe(before)
    expect(listener).not.toHaveBeenCalled()
  })
})

describe("wireInbox", () => {
  it("hides the bot sessions and groups the managed Workspace sessions through scope effects", () => {
    const offHide = vi.fn()
    const offGroup = vi.fn()
    const hide = vi.fn((_source: SessionIdsSource) => offHide)
    const group = vi.fn((_source: InboxGroupsSource) => offGroup)
    const fake = fakeContext({ inboxVisibility: { hide }, inboxGroups: { group } })
    const deps = sources()
    wireInbox(fake.ctx, deps)

    expect(fake.injections).toEqual([["inboxVisibility"], ["inboxGroups"]])
    expect(fake.effects).toEqual([
      { label: "bot-core: hide bot sessions from the inbox", cleanup: offHide },
      { label: "bot-core: group managed Workspace sessions in the inbox", cleanup: offGroup },
    ])

    const hidden = hide.mock.calls[0]?.[0]
    const grouped = group.mock.calls[0]?.[0]
    if (hidden === undefined || grouped === undefined) throw new Error("the inbox was not called")
    expect(hidden.getSnapshot().size).toBe(0)
    const listener = vi.fn()
    hidden.subscribe(listener)
    deps.bots.set(ready([bot]))
    deps.managed.set({ sessions: [managed("a", "w1")] })
    expect(listener).toHaveBeenCalledTimes(1)
    expect([...hidden.getSnapshot()].sort()).toEqual(["m1", "s1"])
    expect(grouped.getSnapshot()).toEqual([
      { id: "bot-core:a", label: "inbox.group:a", sessionIds: ["w1"] },
    ])
  })

  it("does nothing without the inbox services", () => {
    const fake = fakeContext({})
    wireInbox(fake.ctx, sources())
    expect(fake.injections).toEqual([["inboxVisibility"], ["inboxGroups"]])
    expect(fake.effects).toEqual([])
  })
})
