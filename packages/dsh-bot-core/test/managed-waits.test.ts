import { describe, expect, it } from "vitest"
import type { SessionListState, SessionSummary } from "../src/client/dsh/context"
import type { PendingInteraction } from "../src/client/dsh/session"
import type { MainBinding } from "../src/client/main-session"
import {
  clickWaitRow,
  currentMainBot,
  EMPTY_WAIT_PANEL,
  type ManagedWait,
  managedWaitsOf,
  NO_WAIT_ANNOUNCEMENT,
  type WaitAnnouncement,
  waitAnnouncementOf,
  waitIdentity,
  waitPanelOf,
} from "../src/client/managed-waits/waits"
import type { BotsState } from "../src/client/session-classification"
import type { BotsSnapshot } from "../src/shared/bots"
import type { BotManagedSession, BotManagedSessionsSnapshot } from "../src/shared/managed-sessions"
import { bot } from "./support/client"

const summary = (id: string, displayTitle: string, parentId?: string): SessionSummary => ({
  id,
  displayTitle,
  running: false,
  blank: false,
  updatedAt: 0,
  ...(parentId === undefined ? {} : { parentId }),
})

const list = (summaries: readonly SessionSummary[]): SessionListState => ({
  phase: "ready",
  ids: summaries.map((item) => item.id),
  byId: Object.fromEntries(summaries.map((item) => [item.id, item])),
})

const managedSession = (
  sessionId: string,
  extra: Partial<BotManagedSession> = {},
): BotManagedSession => ({
  botId: "a",
  sessionId,
  target: { kind: "workspace", workspaceId: "w1" },
  answerer: "owner",
  origin: "main",
  since: 1,
  ...extra,
})

const managed = (...sessions: BotManagedSession[]): BotManagedSessionsSnapshot => ({
  sessions,
})

const pending = (...entries: readonly (readonly [string, string])[]) =>
  new Map<string, PendingInteraction>(
    entries.map(([sessionId, key]) => [sessionId, { sessionId, key, kind: "test.wait" }]),
  )

const waitsOf = (
  snapshot: BotManagedSessionsSnapshot,
  waiting: ReadonlyMap<string, PendingInteraction>,
  sessions: SessionListState,
  previous: readonly ManagedWait[] = [],
  mainSessionId = "m1",
) => managedWaitsOf("a", mainSessionId, snapshot, waiting, sessions, previous)

const wait = (sessionId: string, key: string, extra: Partial<ManagedWait> = {}): ManagedWait => ({
  sessionId,
  rootSessionId: sessionId,
  key,
  name: sessionId,
  ...extra,
})

describe("managedWaitsOf", () => {
  it("shows the waits of the sessions this bot manages, with the managed label or the session title", () => {
    const sessions = list([summary("s1", "First", undefined), summary("s2", "Second")])
    expect(
      waitsOf(
        managed(managedSession("s1", { label: "Task" }), managedSession("s2")),
        pending(["s1", "k1"], ["s2", "k2"]),
        sessions,
      ),
    ).toEqual([wait("s1", "k1", { name: "Task" }), wait("s2", "k2", { name: "Second" })])
  })

  it("leaves out waits of another bot's session and archived sessions", () => {
    const sessions = list([summary("s1", "One"), summary("s2", "Two"), summary("s3", "Three")])
    expect(
      waitsOf(
        managed(
          managedSession("s1", { botId: "b" }),
          managedSession("s2", { archived: true }),
          managedSession("s3"),
        ),
        pending(["s1", "k1"], ["s2", "k2"], ["s3", "k3"]),
        sessions,
      ),
    ).toEqual([wait("s3", "k3", { name: "Three" })])
  })

  it("leaves out a wait whose session is not in the session list", () => {
    const sessions = list([summary("s1", "One")])
    expect(
      waitsOf(
        managed(managedSession("s1"), managedSession("missing")),
        pending(["missing", "k"]),
        sessions,
      ),
    ).toEqual([])
  })

  it("leaves out the Main itself, also when a managed record names it", () => {
    const sessions = list([summary("m1", "Main"), summary("s1", "One")])
    expect(
      waitsOf(
        managed(managedSession("m1"), managedSession("s1")),
        pending(["m1", "k0"], ["s1", "k1"]),
        sessions,
      ),
    ).toEqual([wait("s1", "k1", { name: "One" })])
    expect(waitsOf(managed(managedSession("m1")), pending(["m1", "k0"]), sessions)).toEqual([])
  })

  it("finds the managed root through the parent chain of a waiting subagent", () => {
    const sessions = list([
      summary("root", "Root"),
      summary("parent", "Parent", "root"),
      summary("child", "Child", "parent"),
    ])
    expect(
      waitsOf(
        managed(managedSession("root", { label: "Task" })),
        pending(["child", "k1"]),
        sessions,
      ),
    ).toEqual([wait("child", "k1", { rootSessionId: "root", name: "Task" })])
  })

  it("names a waiting subagent by the title of the managed root when it has no label", () => {
    const sessions = list([summary("root", "Root"), summary("child", "Child", "root")])
    expect(waitsOf(managed(managedSession("root")), pending(["child", "k1"]), sessions)).toEqual([
      wait("child", "k1", { rootSessionId: "root", name: "Root" }),
    ])
  })

  it("stops at another bot's managed record and survives a parent cycle", () => {
    const sessions = list([
      summary("a", "A", "b"),
      summary("b", "B", "a"),
      summary("other", "Other", "a"),
      summary("theirs", "Theirs"),
      summary("foreign", "Foreign", "theirs"),
    ])
    const snapshot = managed(
      managedSession("theirs", { botId: "b" }),
      managedSession("other", { botId: "b" }),
    )
    expect(waitsOf(snapshot, pending(["a", "ka"]), sessions)).toEqual([])
    expect(waitsOf(snapshot, pending(["other", "ko"], ["foreign", "kf"]), sessions)).toEqual([])
  })

  it("keeps the first seen order when a new wait appears, even when its managed session is older", () => {
    const sessions = list([summary("s1", "One"), summary("s2", "Two"), summary("s3", "Three")])
    const snapshot = managed(
      managedSession("s3", { since: 0 }),
      managedSession("s1", { since: 1 }),
      managedSession("s2", { since: 2 }),
    )
    const before = waitsOf(snapshot, pending(["s1", "k1"], ["s2", "k2"]), sessions)
    expect(before).toEqual([wait("s1", "k1", { name: "One" }), wait("s2", "k2", { name: "Two" })])
    const after = waitsOf(
      snapshot,
      pending(["s3", "k3"], ["s1", "k1"], ["s2", "k2"]),
      sessions,
      before,
    )
    expect(after.map((item) => item.sessionId)).toEqual(["s1", "s2", "s3"])
    expect(waitsOf(snapshot, pending(["s3", "k3"], ["s1", "k1"], ["s2", "k2"]), sessions)).toEqual([
      wait("s3", "k3", { name: "Three" }),
      wait("s1", "k1", { name: "One" }),
      wait("s2", "k2", { name: "Two" }),
    ])
  })

  it("keeps the order and updates the name when a managed label changes", () => {
    const sessions = list([summary("s1", "One"), summary("s2", "Two")])
    const previous = [wait("s1", "k1", { name: "Old" }), wait("s2", "k2", { name: "Two" })]
    expect(
      waitsOf(
        managed(managedSession("s1", { label: "New" }), managedSession("s2")),
        pending(["s1", "k1"], ["s2", "k2"]),
        sessions,
        previous,
      ),
    ).toEqual([wait("s1", "k1", { name: "New" }), wait("s2", "k2", { name: "Two" })])
  })

  it("uses a new interaction key as a new wait in the order", () => {
    const sessions = list([summary("s1", "One"), summary("s2", "Two")])
    const snapshot = managed(managedSession("s1"), managedSession("s2"))
    const before = waitsOf(snapshot, pending(["s1", "old"], ["s2", "k2"]), sessions)
    expect(waitsOf(snapshot, pending(["s1", "new"], ["s2", "k2"]), sessions, before)).toEqual([
      wait("s2", "k2", { name: "Two" }),
      wait("s1", "new", { name: "One" }),
    ])
  })
})

const stateOf = (waits: readonly ManagedWait[]) => waitPanelOf(EMPTY_WAIT_PANEL, waits)

const A = wait("a", "ka")
const B = wait("b", "kb")
const C = wait("c", "kc")

describe("waitPanelOf", () => {
  it("expands the first wait at the start", () => {
    expect(stateOf([A, B])).toEqual({
      waits: [A, B],
      expanded: "a",
      collapsed: false,
    })
    expect(stateOf([])).toEqual(EMPTY_WAIT_PANEL)
  })

  it("never switches or collapses the expanded row when a new wait appears", () => {
    const state = stateOf([A, B])
    expect(waitPanelOf(state, [A, B, C])).toEqual({
      waits: [A, B, C],
      expanded: "a",
      collapsed: false,
    })
  })

  it("keeps the expanded row when another row is answered", () => {
    const state = { ...stateOf([A, B, C]), expanded: "c" }
    expect(waitPanelOf(state, [A, C])).toEqual({
      waits: [A, C],
      expanded: "c",
      collapsed: false,
    })
  })

  it("expands the next row when the expanded one is done, wrapping from the last", () => {
    const state = { ...stateOf([A, B, C]), expanded: "b" }
    expect(waitPanelOf(state, [A, C]).expanded).toBe("c")
    const last = { ...stateOf([A, B, C]), expanded: "c" }
    expect(waitPanelOf(last, [A, B]).expanded).toBe("a")
    const only = { ...stateOf([A]), expanded: "a" }
    expect(waitPanelOf(only, [B]).expanded).toBe("b")
  })

  it("resets when no wait remains", () => {
    const state = { ...stateOf([A, B]), expanded: "b", collapsed: true }
    expect(waitPanelOf(state, [])).toEqual(EMPTY_WAIT_PANEL)
    expect(waitPanelOf(EMPTY_WAIT_PANEL, [C]).expanded).toBe("c")
  })
})

describe("clickWaitRow", () => {
  it("expands the clicked row and collapses the expanded one when clicked again", () => {
    const state = stateOf([A, B])
    const second = clickWaitRow(state, "b")
    expect(second).toEqual({ waits: [A, B], expanded: "b", collapsed: false })
    expect(clickWaitRow(second, "b")).toEqual({
      waits: [A, B],
      expanded: undefined,
      collapsed: true,
    })
    expect(clickWaitRow(second, "missing")).toEqual(second)
  })

  it("stays collapsed on new waits until a row is clicked", () => {
    const state = clickWaitRow(stateOf([A, B]), "a")
    expect(state.collapsed).toBe(true)
    const afterNew = waitPanelOf(state, [A, B, C])
    expect(afterNew).toEqual({ waits: [A, B, C], expanded: undefined, collapsed: true })
    expect(clickWaitRow(afterNew, "a")).toEqual({
      waits: [A, B, C],
      expanded: "a",
      collapsed: false,
    })
  })
})

describe("currentMainBot", () => {
  const target = bot("x", "m1")
  const snapshot: BotsSnapshot = { bots: [target], pending: [], preparingSessionIds: [] }
  const ready: BotsState = { status: "ready", snapshot }
  const binding = (sessionId: string): MainBinding => ({ kind: "session", sessionId })

  it("returns the bot only for the session that is shown and is its current Main", () => {
    expect(currentMainBot(binding("m1"), ready, "m1")).toBe(target)
    expect(currentMainBot(binding("m1"), ready, "s1")).toBeUndefined()
    expect(currentMainBot(binding("w1"), ready, "w1")).toBeUndefined()
    expect(currentMainBot({ kind: "settling" }, ready, "m1")).toBeUndefined()
    expect(currentMainBot(binding("m1"), { status: "loading" }, "m1")).toBeUndefined()
  })
})

describe("waitAnnouncementOf", () => {
  const announce = (name: string) => `${name} is waiting for you`

  it("announces only a wait it has not seen and clears when nothing waits", () => {
    const initial: WaitAnnouncement = { seen: new Set([waitIdentity(A)]), text: "" }
    expect(waitAnnouncementOf(initial, [A], announce)).toEqual({
      seen: new Set([waitIdentity(A)]),
      text: "",
    })
    expect(waitAnnouncementOf(initial, [A, B], announce)).toEqual({
      seen: new Set([waitIdentity(A), waitIdentity(B)]),
      text: "b is waiting for you",
    })
    expect(
      waitAnnouncementOf({ seen: new Set([waitIdentity(A)]), text: "old" }, [A, B], announce),
    ).toEqual({
      seen: new Set([waitIdentity(A), waitIdentity(B)]),
      text: "b is waiting for you",
    })
    expect(waitAnnouncementOf({ seen: new Set(), text: "old" }, [], announce)).toEqual(
      NO_WAIT_ANNOUNCEMENT,
    )
    expect(waitAnnouncementOf(NO_WAIT_ANNOUNCEMENT, [A], announce)).toEqual({
      seen: new Set([waitIdentity(A)]),
      text: "a is waiting for you",
    })
  })
})
