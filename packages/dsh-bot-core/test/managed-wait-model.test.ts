import { describe, expect, it } from "vitest"
import type { SessionListState, SessionSummary } from "../src/client/dsh/context"
import type { PendingInteraction } from "../src/client/dsh/session"
import { createManagedWaitModel } from "../src/client/managed-waits/model"
import type { BotsState } from "../src/client/session-classification"
import type { BotManagedSession, BotManagedSessionsSnapshot } from "../src/shared/managed-sessions"
import { bot, value } from "./support/client"

const summary = (id: string, parentId?: string): SessionSummary => ({
  id,
  displayTitle: id,
  running: false,
  blank: false,
  updatedAt: 0,
  ...(parentId === undefined ? {} : { parentId }),
})

const list = (ids: readonly string[]): SessionListState => ({
  phase: "ready",
  ids,
  byId: Object.fromEntries(ids.map((id) => [id, summary(id)])),
})

const managedSession = (sessionId: string, since: number): BotManagedSession => ({
  botId: "a",
  sessionId,
  target: { kind: "workspace", workspaceId: "w1" },
  answerer: "owner",
  origin: "main",
  since,
})

const waiting = (...sessionIds: readonly string[]) =>
  new Map<string, PendingInteraction>(
    sessionIds.map((sessionId) => [
      sessionId,
      { sessionId, key: `k-${sessionId}`, kind: "test.wait" },
    ]),
  )

describe("createManagedWaitModel", () => {
  it("keeps the first seen order and the expanded row across wait changes", () => {
    const bots = value<BotsState>({
      status: "ready",
      snapshot: { bots: [bot("a", "m1")], pending: [], preparingSessionIds: [] },
    })
    const managed = value<BotManagedSessionsSnapshot>({
      sessions: [managedSession("s3", 0), managedSession("s1", 1), managedSession("s2", 2)],
    })
    const pending = value<ReadonlyMap<string, PendingInteraction>>(waiting("s1", "s2"))
    const sessions = value<SessionListState>(list(["s1", "s2", "s3"]))
    const model = createManagedWaitModel({ bots, managed, pending, sessions }, "a")
    const off = model.subscribe(() => {})
    expect(model.getSnapshot().waits.map((wait) => wait.sessionId)).toEqual(["s1", "s2"])
    expect(model.getSnapshot().expanded).toBe("s1")

    pending.set(waiting("s3", "s1", "s2"))
    expect(model.getSnapshot().waits.map((wait) => wait.sessionId)).toEqual(["s1", "s2", "s3"])
    expect(model.getSnapshot().expanded).toBe("s1")

    model.click("s2")
    expect(model.getSnapshot().expanded).toBe("s2")
    pending.set(waiting("s3", "s1"))
    expect(model.getSnapshot().waits.map((wait) => wait.sessionId)).toEqual(["s1", "s3"])
    expect(model.getSnapshot().expanded).toBe("s3")

    model.click("s3")
    expect(model.getSnapshot()).toMatchObject({ expanded: undefined, collapsed: true })
    pending.set(waiting("s1", "s2", "s3"))
    expect(model.getSnapshot()).toMatchObject({ expanded: undefined, collapsed: true })
    off()
  })
})
