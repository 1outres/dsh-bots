import { describe, expect, it } from "vitest"
import type {
  FeedbackFeatureRecord,
  FeedbackReportRecord,
  FeedbackSettingsRecord,
  FeedbackWorkspaceRecord,
} from "../src/host/feedback/domain"
import { createFeedbackPanel } from "../src/host/feedback/panel"
import { createFeedbackStore } from "../src/host/feedback/store"
import { occurrence, report } from "./support/feedback"
import { memoryTable } from "./support/skills-fs"
import { writeQueue } from "./support/storage"

const OWNER = { kind: "owner" }
const GUEST = { kind: "guest" }

function setup() {
  const store = createFeedbackStore({
    queue: writeQueue(),
    feedbackReports: memoryTable<FeedbackReportRecord>(),
    feedbackSettings: memoryTable<FeedbackSettingsRecord>(),
    feedbackFeature: memoryTable<FeedbackFeatureRecord>(),
    feedbackWorkspaces: memoryTable<FeedbackWorkspaceRecord>(),
  })
  let bots = [
    { id: "a", name: "Mia" },
    { id: "b", name: "Nova" },
  ]
  const botListeners = new Set<() => void>()
  let workspaces = [
    { id: "w1", title: "dsh-bots", path: "/src/dsh-bots" },
    { id: "w2", title: "notes", path: "/src/notes" },
  ]
  const workspaceListeners = new Set<() => void>()
  let clock = 500
  const panel = createFeedbackPanel({
    store,
    bots: () => bots,
    onBots(listener) {
      botListeners.add(listener)
      return () => botListeners.delete(listener)
    },
    workspaces: () => workspaces,
    onWorkspaces(listener) {
      workspaceListeners.add(listener)
      return () => workspaceListeners.delete(listener)
    },
    now: () => ++clock,
  })
  let changes = 0
  panel.subscribe(() => {
    changes += 1
  })
  const setBots = (next: typeof bots) => {
    bots = next
    for (const listener of [...botListeners]) listener()
  }
  const setWorkspaces = (next: typeof workspaces) => {
    workspaces = next
    for (const listener of [...workspaceListeners]) listener()
  }
  return { store, panel, setBots, setWorkspaces, changes: () => changes }
}

describe("the botFeedback panel", () => {
  it("answers only the owner of this DSH", async () => {
    const { panel, store } = setup()
    await store.add(report("fb-1"))
    const refused = "only the owner of this DSH reads and manages feedback"
    expect(() => panel.view(GUEST)).toThrow(refused)
    expect(() => panel.view(undefined)).toThrow(refused)
    expect(() => panel.report(GUEST, "fb-1")).toThrow(refused)
    await expect(panel.setEnabled(GUEST, "a", true)).rejects.toThrow(refused)
    await expect(panel.setStatus(GUEST, "fb-1", "done")).rejects.toThrow(refused)
    await expect(panel.deleteReport(GUEST, "fb-1")).rejects.toThrow(refused)
    await expect(panel.setFeatureEnabled(GUEST, true)).rejects.toThrow(refused)
    await expect(panel.setWorkspaceEnabled(GUEST, "w1", true)).rejects.toThrow(refused)
    expect(store.featureEnabled()).toBe(false)
    expect(store.workspaceEnabled("w1")).toBe(false)
    expect(store.get("fb-1")?.status).toBe("new")
    expect(store.enabled("a")).toBe(false)
  })

  it("lists every bot with its switch and open count, and every report without its texts, newest first", async () => {
    const { panel, store } = setup()
    await store.setEnabled("b", true)
    await store.add(report("fb-1", { lastAt: 10, occurrences: 2 }))
    await store.add(report("fb-2", { lastAt: 20, status: "done", statusAt: 21 }))
    await store.add(report("fb-3", { botId: "b", botName: "Nova", lastAt: 15, kind: "idea" }))
    const view = panel.view(OWNER)
    expect(view.bots).toEqual([
      { botId: "a", name: "Mia", enabled: false, open: 1 },
      { botId: "b", name: "Nova", enabled: true, open: 1 },
    ])
    expect(view.reports.map((summary) => summary.id)).toEqual(["fb-2", "fb-3", "fb-1"])
    expect(view.reports[2]).toEqual({
      id: "fb-1",
      bot: { botId: "a", name: "Mia", deleted: false },
      kind: "bug",
      status: "new",
      title: "Report fb-1",
      occurrences: 2,
      createdAt: 1,
      lastAt: 10,
      sessionKind: "main",
    })
    expect(JSON.stringify(view)).not.toContain("Fill a login form")
  })

  it("shows a bot's current name, and the name it had when it reported once it is deleted", async () => {
    const { panel, store, setBots } = setup()
    await store.add(report("fb-1", { botName: "Old Mia" }))
    expect(panel.view(OWNER).reports[0]?.bot).toEqual({ botId: "a", name: "Mia", deleted: false })
    setBots([{ id: "b", name: "Nova" }])
    expect(panel.view(OWNER).reports[0]?.bot).toEqual({
      botId: "a",
      name: "Old Mia",
      deleted: true,
    })
    expect(panel.report(OWNER, "fb-1").bot).toEqual({ botId: "a", name: "Old Mia", deleted: true })
  })

  it("reads one report in full", async () => {
    const { panel, store } = setup()
    await store.add(report("fb-1", { workaround: "typed it", recent: [occurrence(5)] }))
    const { bot, ...rest } = panel.report(OWNER, "fb-1")
    const {
      botId: _botId,
      botName: _botName,
      ...stored
    } = report("fb-1", {
      workaround: "typed it",
      recent: [occurrence(5)],
    })
    expect(bot).toEqual({ botId: "a", name: "Mia", deleted: false })
    expect(rest).toEqual(stored)
    expect(() => panel.report(OWNER, "fb-9")).toThrow('there is no feedback "fb-9"')
    expect(() => panel.report(OWNER, 3)).toThrow("the report id must be text")
  })

  it("shows and changes the Host switch of the feature, and refuses a value that is not true or false", async () => {
    const { panel, store } = setup()
    expect(panel.view(OWNER).enabled).toBe(false)
    const on = await panel.setFeatureEnabled(OWNER, true)
    expect(on.enabled).toBe(true)
    expect(store.featureEnabled()).toBe(true)
    expect((await panel.setFeatureEnabled(OWNER, false)).enabled).toBe(false)
    await expect(panel.setFeatureEnabled(OWNER, "on")).rejects.toThrow(
      "enabled must be true or false",
    )
  })

  it("turns a bot on and off, and refuses a bot that does not exist or a value that is not true or false", async () => {
    const { panel, store } = setup()
    const view = await panel.setEnabled(OWNER, "a", true)
    expect(store.enabled("a")).toBe(true)
    expect(view.bots[0]).toMatchObject({ botId: "a", enabled: true })
    await panel.setEnabled(OWNER, "a", false)
    expect(store.enabled("a")).toBe(false)
    await expect(panel.setEnabled(OWNER, "z", true)).rejects.toThrow('there is no bot "z"')
    await expect(panel.setEnabled(OWNER, "a", "yes")).rejects.toThrow(
      "enabled must be true or false",
    )
  })

  it("lists every DSH Workspace with its switch, in DSH's order", async () => {
    const { panel, store } = setup()
    await store.setWorkspaceEnabled("w2", true)
    expect(panel.view(OWNER).workspaces).toEqual([
      { workspaceId: "w1", title: "dsh-bots", path: "/src/dsh-bots", enabled: false },
      { workspaceId: "w2", title: "notes", path: "/src/notes", enabled: true },
    ])
  })

  it("turns a Workspace on and off, and refuses a Workspace that does not exist or a value that is not true or false", async () => {
    const { panel, store } = setup()
    const view = await panel.setWorkspaceEnabled(OWNER, "w1", true)
    expect(store.workspaceEnabled("w1")).toBe(true)
    expect(view.workspaces[0]).toMatchObject({ workspaceId: "w1", enabled: true })
    await panel.setWorkspaceEnabled(OWNER, "w1", false)
    expect(store.workspaceEnabled("w1")).toBe(false)
    await expect(panel.setWorkspaceEnabled(OWNER, "w9", true)).rejects.toThrow(
      'there is no Workspace "w9"',
    )
    await expect(panel.setWorkspaceEnabled(OWNER, "w1", "yes")).rejects.toThrow(
      "enabled must be true or false",
    )
    expect(store.workspaceEnabled("w9")).toBe(false)
  })

  it("changes a report's status with the time, and refuses an unknown status or report", async () => {
    const { panel, store } = setup()
    await store.add(report("fb-1"))
    const view = await panel.setStatus(OWNER, "fb-1", "acknowledged")
    expect(store.get("fb-1")).toMatchObject({ status: "acknowledged", statusAt: 501 })
    expect(view.reports[0]?.status).toBe("acknowledged")
    await expect(panel.setStatus(OWNER, "fb-1", "closed")).rejects.toThrow(
      "status must be one of new, acknowledged, done, wontfix",
    )
    await expect(panel.setStatus(OWNER, "fb-9", "done")).rejects.toThrow(
      'there is no feedback "fb-9"',
    )
  })

  it("deletes a report", async () => {
    const { panel, store } = setup()
    await store.add(report("fb-1"))
    const view = await panel.deleteReport(OWNER, "fb-1")
    expect(view.reports).toEqual([])
    expect(store.get("fb-1")).toBeUndefined()
  })

  it("tells its watchers when a report, a setting or a bot changes", async () => {
    const { panel, store, setBots, changes } = setup()
    await store.add(report("fb-1"))
    await store.addOccurrence("a", "fb-1", occurrence(4))
    await panel.setStatus(OWNER, "fb-1", "done")
    await panel.setEnabled(OWNER, "a", true)
    await panel.deleteReport(OWNER, "fb-1")
    setBots([{ id: "a", name: "Mia 2" }])
    expect(changes()).toBe(6)
    await panel.setWorkspaceEnabled(OWNER, "w1", true)
    expect(changes()).toBe(7)
  })

  it("tells its watchers when the DSH Workspaces change", () => {
    const { panel, setWorkspaces, changes } = setup()
    setWorkspaces([{ id: "w1", title: "dsh-bots", path: "/src/dsh-bots" }])
    expect(changes()).toBe(1)
    expect(panel.view(OWNER).workspaces.map((workspace) => workspace.workspaceId)).toEqual(["w1"])
  })
})
