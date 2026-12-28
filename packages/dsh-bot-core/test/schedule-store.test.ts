import { describe, expect, it } from "vitest"
import type { JobRecord, RunRecord } from "../src/host/schedule/domain"
import { createScheduleStore } from "../src/host/schedule/store"
import { writeQueue } from "./support/storage"

function table<V>() {
  const rows = new Map<string, V>()
  let scans = 0
  let writeFailure: Error | undefined
  let deleteFailure: Error | undefined
  return {
    rows,
    scans: () => scans,
    failWrites(error: Error | undefined) {
      writeFailure = error
    },
    failDeletes(error: Error | undefined) {
      deleteFailure = error
    },
    get: (key: string) => rows.get(key),
    entries() {
      scans += 1
      return rows.entries()
    },
    put: async (key: string, value: V) => {
      if (writeFailure !== undefined) throw writeFailure
      rows.set(key, value)
    },
    delete: async (key: string) => {
      if (deleteFailure !== undefined) throw deleteFailure
      return rows.delete(key)
    },
  }
}

const job = (overrides: Partial<JobRecord> = {}): JobRecord => ({
  botId: "b1",
  name: "Digest",
  mode: "main",
  schedule: { kind: "every", everySeconds: 3600 },
  timezone: "UTC",
  instruction: "Summarize the inbox.",
  enabled: true,
  createdBy: { sessionId: "main-1" },
  createdAt: 1,
  updatedAt: 1,
  failureStreak: 0,
  ...overrides,
})

const run = (overrides: Partial<RunRecord> = {}): RunRecord => ({
  botId: "b1",
  jobId: "job-1",
  trigger: "schedule",
  scheduledAt: 1,
  startedAt: 1,
  state: "ran",
  endedAt: 1,
  ...overrides,
})

function setup(
  options: {
    readonly keepRuns?: number
    readonly stored?: readonly (readonly [string, RunRecord])[]
  } = {},
) {
  const jobs = table<JobRecord>()
  const runs = table<RunRecord>()
  for (const [id, record] of options.stored ?? []) runs.rows.set(id, record)
  const store = createScheduleStore({
    queue: writeQueue(),
    jobs,
    runs,
    keepRuns: options.keepRuns ?? 10,
  })
  return { jobs, runs, store }
}

describe("the schedule store's runs of a session", () => {
  it("finds the first stored run of each session without scanning the runs table again", () => {
    const { runs, store } = setup({
      stored: [
        ["run-1", run({ sessionId: "s1", startedAt: 100 })],
        ["run-2", run({ sessionId: "s1", startedAt: 1 })],
        ["run-3", run({ sessionId: "s2" })],
      ],
    })
    const scans = runs.scans()
    expect(store.runOfSession("s1")).toMatchObject({ id: "run-1", sessionId: "s1" })
    expect(store.runOfSession("s2")).toMatchObject({ id: "run-3", sessionId: "s2" })
    expect(store.runOfSession("missing")).toBeUndefined()
    expect(store.runOfSession("s1")).toMatchObject({ id: "run-1" })
    expect(runs.scans()).toBe(scans)
  })

  it("updates the index after a put and a delete of the first run", async () => {
    const { jobs, store } = setup({
      stored: [
        ["run-1", run({ sessionId: "s1", jobId: "job-1" })],
        ["run-2", run({ sessionId: "s1", jobId: "job-1" })],
      ],
    })
    await store.putJob("job-1", job())
    await store.putRun("run-3", run({ sessionId: "s1", jobId: "job-1" }))
    expect(store.runOfSession("s1")?.id).toBe("run-1")
    await store.putRun("run-1", run({ sessionId: "s1", jobId: "missing" }))
    expect(store.runOfSession("s1")?.id).toBe("run-2")
    await store.putRun("run-2", run({ sessionId: "s2", jobId: "job-1" }))
    expect(store.runOfSession("s1")?.id).toBe("run-3")
    expect(store.runOfSession("s2")?.id).toBe("run-2")
    expect(jobs.rows.get("job-1")?.name).toBe("Digest")
  })

  it("promotes the next run when dropEnded removes the first one", async () => {
    const { store } = setup({ keepRuns: 1 })
    await store.putJob("job-1", job())
    await store.putRun("run-1", run({ sessionId: "s1", startedAt: 1 }))
    await store.putRun("run-2", run({ sessionId: "s1", startedAt: 2 }))
    expect(store.runs("job-1").map((item) => item.id)).toEqual(["run-2"])
    expect(store.runOfSession("s1")).toMatchObject({ id: "run-2", sessionId: "s1" })
  })

  it("drops the removed runs of a purged bot from the index", async () => {
    const { runs, store } = setup({
      stored: [
        ["run-1", run({ botId: "gone", sessionId: "s1" })],
        ["run-2", run({ botId: "kept", sessionId: "s1" })],
        ["run-3", run({ botId: "gone", sessionId: "s2", state: "running" })],
      ],
    })
    await store.purge((botId) => botId === "kept")
    expect(runs.rows.has("run-1")).toBe(false)
    expect(runs.rows.has("run-2")).toBe(true)
    expect(runs.rows.has("run-3")).toBe(true)
    expect(store.runOfSession("s1")).toMatchObject({ id: "run-2" })
    expect(store.runOfSession("s2")).toMatchObject({ id: "run-3" })
  })

  it("forgets the runs of a deleted job", async () => {
    const { store } = setup()
    await store.putJob("job-1", job())
    await store.putRun("run-1", run({ sessionId: "s1" }))
    expect(store.runOfSession("s1")).toMatchObject({ id: "run-1" })
    await store.deleteJob("job-1")
    expect(store.runOfSession("s1")).toBeUndefined()
  })

  it("keeps the index unchanged when a write or delete fails", async () => {
    const { jobs, runs, store } = setup({
      stored: [["run-1", run({ sessionId: "s1", jobId: "job-1" })]],
    })
    await store.putJob("job-1", job())
    runs.failWrites(new Error("no space"))
    await expect(store.putRun("run-2", run({ sessionId: "s2", jobId: "job-1" }))).rejects.toThrow(
      "no space",
    )
    await expect(store.putRun("run-1", run({ sessionId: "s2", jobId: "job-1" }))).rejects.toThrow(
      "no space",
    )
    expect(store.runOfSession("s1")).toMatchObject({ id: "run-1" })
    expect(store.runOfSession("s2")).toBeUndefined()
    runs.failWrites(undefined)
    runs.failDeletes(new Error("still busy"))
    await expect(
      store.putRun("run-1", run({ sessionId: "s1", jobId: "missing", state: "ran" })),
    ).rejects.toThrow("still busy")
    expect(store.runOfSession("s1")).toMatchObject({ id: "run-1" })
    expect(jobs.rows.has("job-1")).toBe(true)
  })
})
