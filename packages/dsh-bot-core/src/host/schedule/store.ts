import type { BotTable } from "../registry"
import type { WriteQueue } from "../storage/lifetime"
import type { JobRecord, RunRecord, ScheduleJob, ScheduleRun } from "./domain"

export interface ScheduleStoreDeps {
  readonly queue: WriteQueue
  jobs: BotTable<JobRecord>
  runs: BotTable<RunRecord>
  readonly keepRuns: number
}

export interface ScheduleStore {
  jobs(botId?: string): ScheduleJob[]
  job(id: string): ScheduleJob | undefined
  putJob(id: string, record: JobRecord): Promise<ScheduleJob>
  deleteJob(id: string): Promise<void>
  runs(jobId: string): ScheduleRun[]
  run(id: string): ScheduleRun | undefined
  runOfSession(sessionId: string): ScheduleRun | undefined
  running(): ScheduleRun[]
  putRun(id: string, record: RunRecord): Promise<ScheduleRun>
  purge(keep: (botId: string) => boolean): Promise<void>
}

function stored<V extends object>(value: V & { readonly id?: string }): V {
  const { id: _id, ...record } = value
  return record as V
}

export function createScheduleStore(deps: ScheduleStoreDeps): ScheduleStore {
  const allRuns = () =>
    [...deps.runs.entries()].map(([id, record]): ScheduleRun => ({ ...record, id }))
  const runsOf = (jobId: string) =>
    allRuns()
      .filter((run) => run.jobId === jobId)
      .sort((a, b) => b.startedAt - a.startedAt || b.id.localeCompare(a.id))
  const orders = new Map<string, number>()
  const runsBySession = new Map<string, Set<string>>()
  const firstBySession = new Map<string, string>()
  let nextOrder = 0

  const recomputeFirst = (sessionId: string) => {
    const ids = runsBySession.get(sessionId)
    if (ids === undefined || ids.size === 0) {
      runsBySession.delete(sessionId)
      firstBySession.delete(sessionId)
      return
    }
    let first: string | undefined
    let order = Number.POSITIVE_INFINITY
    for (const id of ids) {
      const candidate = orders.get(id)
      if (candidate !== undefined && candidate < order) {
        first = id
        order = candidate
      }
    }
    if (first === undefined) {
      runsBySession.delete(sessionId)
      firstBySession.delete(sessionId)
    } else {
      firstBySession.set(sessionId, first)
    }
  }

  for (const [id, record] of deps.runs.entries()) {
    orders.set(id, nextOrder)
    nextOrder += 1
    const sessionId = record.sessionId
    if (sessionId === undefined) continue
    let ids = runsBySession.get(sessionId)
    if (ids === undefined) {
      ids = new Set()
      runsBySession.set(sessionId, ids)
    }
    ids.add(id)
    if (!firstBySession.has(sessionId)) firstBySession.set(sessionId, id)
  }

  const indexPut = (id: string, previous: RunRecord | undefined, value: RunRecord) => {
    if (previous === undefined) {
      orders.set(id, nextOrder)
      nextOrder += 1
    }
    const previousSession = previous?.sessionId
    const nextSession = value.sessionId
    if (previousSession === nextSession) return
    if (previousSession !== undefined) {
      runsBySession.get(previousSession)?.delete(id)
      recomputeFirst(previousSession)
    }
    if (nextSession !== undefined) {
      let ids = runsBySession.get(nextSession)
      if (ids === undefined) {
        ids = new Set()
        runsBySession.set(nextSession, ids)
      }
      ids.add(id)
      recomputeFirst(nextSession)
    }
  }

  const indexDelete = (id: string, previous: RunRecord | undefined) => {
    if (!orders.has(id)) return
    orders.delete(id)
    const sessionId = previous?.sessionId
    if (sessionId === undefined) return
    runsBySession.get(sessionId)?.delete(id)
    recomputeFirst(sessionId)
  }

  const writeRun = async (id: string, value: RunRecord) => {
    const previous = deps.runs.get(id)
    await deps.runs.put(id, value)
    indexPut(id, previous, value)
  }

  const deleteRun = async (id: string, previous = deps.runs.get(id)) => {
    await deps.runs.delete(id)
    indexDelete(id, previous)
  }

  const dropEnded = async (jobId: string, keep: number) => {
    const ended = runsOf(jobId).filter((run) => run.state !== "running")
    for (const run of ended.slice(keep)) await deleteRun(run.id, run)
  }

  return {
    jobs: (botId) =>
      [...deps.jobs.entries()]
        .map(([id, record]): ScheduleJob => ({ ...record, id }))
        .filter((job) => botId === undefined || job.botId === botId)
        .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id)),
    job(id) {
      const record = deps.jobs.get(id)
      return record === undefined ? undefined : { ...record, id }
    },
    putJob: (id, record) =>
      deps.queue.run(async () => {
        const value = stored(record)
        await deps.jobs.put(id, value)
        return { ...value, id }
      }),
    deleteJob: (id) =>
      deps.queue.run(async () => {
        await deps.jobs.delete(id)
        await dropEnded(id, 0)
      }),
    runs: runsOf,
    run(id) {
      const record = deps.runs.get(id)
      return record === undefined ? undefined : { ...record, id }
    },
    runOfSession(sessionId) {
      const id = firstBySession.get(sessionId)
      if (id === undefined) return undefined
      const record = deps.runs.get(id)
      return record === undefined ? undefined : { ...record, id }
    },
    running: () => allRuns().filter((run) => run.state === "running"),
    putRun: (id, record) =>
      deps.queue.run(async () => {
        const value = stored(record)
        if (value.state !== "running" && deps.jobs.get(value.jobId) === undefined) {
          await deleteRun(id)
          return { ...value, id }
        }
        await writeRun(id, value)
        await dropEnded(value.jobId, deps.keepRuns)
        return { ...value, id }
      }),
    purge: (keep) =>
      deps.queue.run(async () => {
        for (const [id, record] of [...deps.jobs.entries()]) {
          if (!keep(record.botId)) await deps.jobs.delete(id)
        }
        for (const [id, record] of [...deps.runs.entries()]) {
          if (!keep(record.botId) && record.state !== "running") await deleteRun(id, record)
        }
      }),
  }
}
