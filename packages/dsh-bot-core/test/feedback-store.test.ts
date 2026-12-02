import { describe, expect, it } from "vitest"
import {
  FEEDBACK_DOMAIN,
  type FeedbackFeatureRecord,
  type FeedbackReportRecord,
  type FeedbackSettingsRecord,
  type FeedbackWorkspaceRecord,
} from "../src/host/feedback/domain"
import { createFeedbackStore } from "../src/host/feedback/store"
import type { BotTable } from "../src/host/registry"
import { createStorageLifetime, StorageClosedError } from "../src/host/storage/lifetime"
import { occurrence, report } from "./support/feedback"
import { memoryTable } from "./support/skills-fs"
import { writeQueue } from "./support/storage"
import { memoryFacility } from "./support/storage-facility"

function setup() {
  const feedbackReports = memoryTable<FeedbackReportRecord>()
  const feedbackSettings = memoryTable<FeedbackSettingsRecord>()
  const feedbackFeature = memoryTable<FeedbackFeatureRecord>()
  const feedbackWorkspaces = memoryTable<FeedbackWorkspaceRecord>()
  const store = createFeedbackStore({
    queue: writeQueue(),
    feedbackReports,
    feedbackSettings,
    feedbackFeature,
    feedbackWorkspaces,
  })
  let changes = 0
  store.subscribe(() => {
    changes += 1
  })
  return {
    store,
    feedbackReports,
    feedbackSettings,
    feedbackFeature,
    feedbackWorkspaces,
    changes: () => changes,
  }
}

describe("the feedback store", () => {
  it("keeps a bot off until its owner turns feedback on, and forgets the setting when turned off", async () => {
    const { store, feedbackSettings, changes } = setup()
    expect(store.enabled("a")).toBe(false)
    await store.setEnabled("a", true)
    expect(store.enabled("a")).toBe(true)
    expect(feedbackSettings.rows.get("a")).toEqual({ enabled: true })
    await store.setEnabled("a", false)
    expect(store.enabled("a")).toBe(false)
    expect(feedbackSettings.rows.has("a")).toBe(false)
    expect(changes()).toBe(2)
  })

  it("keeps the feature off for the whole Host until the owner turns it on, and keeps each bot's setting and the reports while it is off", async () => {
    const { store, feedbackFeature, changes } = setup()
    expect(store.featureEnabled()).toBe(false)
    await store.setEnabled("a", true)
    await store.add(report("fb-1"))
    await store.setFeatureEnabled(true)
    expect(store.featureEnabled()).toBe(true)
    expect([...feedbackFeature.rows]).toEqual([["feedback", { enabled: true }]])
    await store.setFeatureEnabled(false)
    expect(store.featureEnabled()).toBe(false)
    expect(feedbackFeature.rows.size).toBe(0)
    expect(store.enabled("a")).toBe(true)
    expect(store.get("fb-1")).toBeDefined()
    expect(changes()).toBe(4)
  })

  it("keeps a Workspace off until the owner turns it on, and forgets the setting when turned off", async () => {
    const { store, feedbackWorkspaces, changes } = setup()
    expect(store.workspaceEnabled("w1")).toBe(false)
    await store.setWorkspaceEnabled("w1", true)
    await store.setWorkspaceEnabled("w2", true)
    expect(store.workspaceEnabled("w1")).toBe(true)
    expect(feedbackWorkspaces.rows.get("w1")).toEqual({ enabled: true })
    await store.setWorkspaceEnabled("w1", false)
    expect(store.workspaceEnabled("w1")).toBe(false)
    expect(store.workspaceEnabled("w2")).toBe(true)
    expect(feedbackWorkspaces.rows.has("w1")).toBe(false)
    expect(changes()).toBe(3)
  })

  it("forgets only the Workspaces that are gone, and tells nobody when none is", async () => {
    const { store, changes } = setup()
    await store.setWorkspaceEnabled("w1", true)
    await store.setWorkspaceEnabled("w2", true)
    await store.forgetWorkspaces((workspaceId) => workspaceId === "w2")
    expect(store.workspaceEnabled("w1")).toBe(false)
    expect(store.workspaceEnabled("w2")).toBe(true)
    expect(changes()).toBe(3)
    await store.forgetWorkspaces(() => true)
    expect(changes()).toBe(3)
  })

  it("stores a report and reads it back", async () => {
    const { store, changes } = setup()
    await store.add(report("fb-1"))
    expect(store.get("fb-1")).toEqual(report("fb-1"))
    expect(store.reports()).toEqual([report("fb-1")])
    expect(changes()).toBe(1)
  })

  it("adds an occurrence to an open report of the bot, newest first, keeping the latest ten", async () => {
    const { store } = setup()
    await store.add(report("fb-1"))
    for (let at = 2; at <= 13; at += 1) await store.addOccurrence("a", "fb-1", occurrence(at))
    const stored = store.get("fb-1") as FeedbackReportRecord
    expect(stored.occurrences).toBe(13)
    expect(stored.lastAt).toBe(13)
    expect(stored.recent.map((entry) => entry.at)).toEqual([13, 12, 11, 10, 9, 8, 7, 6, 5, 4])
  })

  it("refuses an occurrence for a closed report, another bot's report or an unknown one, and writes nothing", async () => {
    const { store } = setup()
    await store.add(report("fb-1", { status: "done", statusAt: 5 }))
    await store.add(report("fb-2", { botId: "b" }))
    for (const [botId, id] of [
      ["a", "fb-1"],
      ["a", "fb-2"],
      ["a", "fb-3"],
    ] as const) {
      await expect(store.addOccurrence(botId, id, occurrence(9))).rejects.toMatchObject({
        code: "not-open",
        reportId: id,
      })
    }
    expect(store.get("fb-1")?.occurrences).toBe(1)
    expect(store.get("fb-2")?.occurrences).toBe(1)
  })

  it("changes a status with its time, and keeps only a bot's newest 200 closed reports", async () => {
    const { store } = setup()
    for (let index = 1; index <= 200; index += 1) {
      await store.add(report(`old-${index}`, { status: "done", statusAt: index }))
    }
    await store.add(report("other", { botId: "b", status: "wontfix", statusAt: 0 }))
    await store.add(report("open"))
    await store.add(report("fb-1"))
    await store.setStatus("fb-1", "acknowledged", 300)
    expect(store.get("fb-1")).toMatchObject({ status: "acknowledged", statusAt: 300 })
    expect(store.get("old-1")).toBeDefined()
    await store.setStatus("fb-1", "wontfix", 301)
    expect(store.get("old-1")).toBeUndefined()
    expect(store.get("old-2")).toBeDefined()
    expect(store.get("other")).toBeDefined()
    expect(store.get("open")).toBeDefined()
    expect(
      store.reports().filter((entry) => entry.botId === "a" && entry.status !== "new"),
    ).toHaveLength(200)
  })

  it("refuses to change or delete a report it does not have", async () => {
    const { store } = setup()
    await expect(store.setStatus("fb-9", "done", 1)).rejects.toMatchObject({ code: "unknown" })
    await expect(store.delete("fb-9")).rejects.toMatchObject({ code: "unknown" })
  })

  it("refuses a report whose id it already has, and keeps the first one", async () => {
    const { store } = setup()
    await store.add(report("fb-1"))
    await expect(store.add(report("fb-1", { title: "Other" }))).rejects.toMatchObject({
      code: "exists",
    })
    expect(store.get("fb-1")?.title).toBe("Report fb-1")
  })

  it("deletes a report", async () => {
    const { store } = setup()
    await store.add(report("fb-1"))
    await store.delete("fb-1")
    expect(store.get("fb-1")).toBeUndefined()
  })

  it("forgets the settings of deleted bots and keeps their reports", async () => {
    const { store } = setup()
    await store.setEnabled("a", true)
    await store.setEnabled("b", true)
    await store.add(report("fb-1"))
    await store.forgetSettings((botId) => botId === "b")
    expect(store.enabled("a")).toBe(false)
    expect(store.enabled("b")).toBe(true)
    expect(store.get("fb-1")).toBeDefined()
  })
})

interface FeedbackDomain {
  table(name: "reports"): BotTable<FeedbackReportRecord>
  table(name: "settings"): BotTable<FeedbackSettingsRecord>
  table(name: "feature"): BotTable<FeedbackFeatureRecord>
  table(name: "workspaces"): BotTable<FeedbackWorkspaceRecord>
  close(): Promise<void>
}

const BEFORE_THE_SWITCH = {
  ...FEEDBACK_DOMAIN,
  tables: {
    reports: FEEDBACK_DOMAIN.tables.reports,
    settings: FEEDBACK_DOMAIN.tables.settings,
  },
}

const BEFORE_THE_WORKSPACES = {
  ...FEEDBACK_DOMAIN,
  tables: {
    reports: FEEDBACK_DOMAIN.tables.reports,
    settings: FEEDBACK_DOMAIN.tables.settings,
    feature: FEEDBACK_DOMAIN.tables.feature,
  },
}

describe("the feedback store on DSH's storage domain", () => {
  const openStore = async (memory: ReturnType<typeof memoryFacility>) => {
    const lifetime = createStorageLifetime()
    const domain = await lifetime.open(() => memory.open<FeedbackDomain>(FEEDBACK_DOMAIN))
    const store = createFeedbackStore({
      queue: lifetime.queue(),
      feedbackReports: domain.table("reports"),
      feedbackSettings: domain.table("settings"),
      feedbackFeature: domain.table("feature"),
      feedbackWorkspaces: domain.table("workspaces"),
    })
    return { store, lifetime }
  }

  it("opens what the version before the Host switch stored, with the switch off and the reports and bot settings kept", async () => {
    const memory = memoryFacility()
    const lifetime = createStorageLifetime()
    const domain = await lifetime.open(() => memory.open<FeedbackDomain>(BEFORE_THE_SWITCH))
    await domain.table("reports").put("fb-1", report("fb-1"))
    await domain.table("settings").put("a", { enabled: true })
    await lifetime.close()
    expect(memory.records("dsh_bot_feedback", "feature")).toEqual({})
    const { store } = await openStore(memory)
    expect(store.featureEnabled()).toBe(false)
    expect(store.enabled("a")).toBe(true)
    expect(store.reports().map((entry) => entry.id)).toEqual(["fb-1"])
    await store.setFeatureEnabled(true)
    expect(memory.records("dsh_bot_feedback", "feature")).toEqual({ feedback: { enabled: true } })
  })

  it("opens what the version before the Workspace switches stored, with every Workspace off and the rest kept", async () => {
    const memory = memoryFacility()
    const lifetime = createStorageLifetime()
    const domain = await lifetime.open(() => memory.open<FeedbackDomain>(BEFORE_THE_WORKSPACES))
    await domain.table("reports").put("fb-1", report("fb-1"))
    await domain.table("settings").put("a", { enabled: true })
    await domain.table("feature").put("feedback", { enabled: true })
    await lifetime.close()
    expect(memory.records("dsh_bot_feedback", "workspaces")).toEqual({})
    const { store } = await openStore(memory)
    expect(store.workspaceEnabled("w1")).toBe(false)
    expect(store.featureEnabled()).toBe(true)
    expect(store.enabled("a")).toBe(true)
    expect(store.reports().map((entry) => entry.id)).toEqual(["fb-1"])
    await store.setWorkspaceEnabled("w1", true)
    expect(memory.records("dsh_bot_feedback", "workspaces")).toEqual({ w1: { enabled: true } })
  })

  it("skips a stored report that does not fit the schema, such as a closed one without its time", async () => {
    const memory = memoryFacility()
    const first = await openStore(memory)
    await first.store.add(report("fb-1"))
    await first.lifetime.close()
    const { statusAt: _statusAt, ...closedWithoutTime } = report("fb-2", {
      status: "done",
      statusAt: 3,
    })
    memory.records("dsh_bot_feedback", "reports")["fb-2"] = closedWithoutTime
    const second = await openStore(memory)
    expect(second.store.reports().map((entry) => entry.id)).toEqual(["fb-1"])
    expect(memory.backups("dsh_bot_feedback")).toEqual({ "reports/fb-2.backup": closedWithoutTime })
  })

  it("refuses writes once its storage closes", async () => {
    const memory = memoryFacility()
    const { store, lifetime } = await openStore(memory)
    await lifetime.close()
    await expect(store.add(report("fb-1"))).rejects.toBeInstanceOf(StorageClosedError)
    await expect(store.setEnabled("a", true)).rejects.toBeInstanceOf(StorageClosedError)
    await expect(store.setWorkspaceEnabled("w1", true)).rejects.toBeInstanceOf(StorageClosedError)
    expect(memory.records("dsh_bot_feedback", "reports")).toEqual({})
  })
})
