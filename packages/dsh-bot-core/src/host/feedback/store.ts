import { FEEDBACK_LIMITS, type FeedbackStatus, isOpenFeedback } from "../../shared/feedback"
import type { BotTable } from "../registry"
import type { WriteQueue } from "../storage/lifetime"
import {
  type ClosedFeedbackReport,
  type FeedbackOccurrenceRecord,
  type FeedbackReportRecord,
  type FeedbackSettingsRecord,
  isClosedReport,
} from "./domain"

export interface FeedbackStoreDeps {
  readonly queue: WriteQueue
  readonly feedbackReports: BotTable<FeedbackReportRecord>
  readonly feedbackSettings: BotTable<FeedbackSettingsRecord>
}

export interface FeedbackStore {
  enabled(botId: string): boolean
  setEnabled(botId: string, enabled: boolean): Promise<void>
  reports(): readonly FeedbackReportRecord[]
  get(reportId: string): FeedbackReportRecord | undefined
  add(report: FeedbackReportRecord): Promise<void>
  addOccurrence(
    botId: string,
    reportId: string,
    occurrence: FeedbackOccurrenceRecord,
  ): Promise<FeedbackReportRecord>
  setStatus(reportId: string, status: FeedbackStatus, at: number): Promise<void>
  delete(reportId: string): Promise<void>
  forgetSettings(keep: (botId: string) => boolean): Promise<void>
  subscribe(listener: () => void): () => void
}

export type FeedbackStoreFailure = "unknown" | "not-open" | "exists"

export class FeedbackStoreError extends Error {
  override readonly name = "FeedbackStoreError"
  constructor(
    readonly code: FeedbackStoreFailure,
    readonly reportId: string,
  ) {
    super(`${code}: ${reportId}`)
  }
}

const closedOldestFirst = (left: ClosedFeedbackReport, right: ClosedFeedbackReport) =>
  left.statusAt - right.statusAt || (left.id < right.id ? -1 : 1)

export function createFeedbackStore(deps: FeedbackStoreDeps): FeedbackStore {
  const { queue, feedbackReports, feedbackSettings } = deps
  const listeners = new Set<() => void>()
  const changed = () => {
    for (const listener of [...listeners]) listener()
  }
  const reports = () => [...feedbackReports.entries()].map(([, record]) => record)
  const known = (reportId: string): FeedbackReportRecord => {
    const record = feedbackReports.get(reportId)
    if (record === undefined) throw new FeedbackStoreError("unknown", reportId)
    return record
  }
  const surplusClosed = (botId: string) =>
    reports()
      .filter(isClosedReport)
      .filter((record) => record.botId === botId)
      .sort(closedOldestFirst)
      .slice(0, -FEEDBACK_LIMITS.closedPerBot)
  return {
    enabled: (botId) => feedbackSettings.get(botId)?.enabled === true,
    setEnabled: (botId, enabled) =>
      queue.run(async () => {
        if (enabled) await feedbackSettings.put(botId, { enabled: true })
        else await feedbackSettings.delete(botId)
        changed()
      }),
    reports,
    get: (reportId) => feedbackReports.get(reportId),
    add: (report) =>
      queue.run(async () => {
        if (feedbackReports.get(report.id) !== undefined) {
          throw new FeedbackStoreError("exists", report.id)
        }
        await feedbackReports.put(report.id, report)
        changed()
      }),
    addOccurrence: (botId, reportId, occurrence) =>
      queue.run(async () => {
        const record = feedbackReports.get(reportId)
        if (record === undefined || record.botId !== botId || !isOpenFeedback(record.status)) {
          throw new FeedbackStoreError("not-open", reportId)
        }
        const next: FeedbackReportRecord = {
          ...record,
          lastAt: occurrence.at,
          occurrences: record.occurrences + 1,
          recent: [occurrence, ...record.recent].slice(0, FEEDBACK_LIMITS.recent),
        }
        await feedbackReports.put(reportId, next)
        changed()
        return next
      }),
    setStatus: (reportId, status, at) =>
      queue.run(async () => {
        const record = known(reportId)
        await feedbackReports.put(reportId, { ...record, status, statusAt: at })
        for (const old of surplusClosed(record.botId)) await feedbackReports.delete(old.id)
        changed()
      }),
    delete: (reportId) =>
      queue.run(async () => {
        known(reportId)
        await feedbackReports.delete(reportId)
        changed()
      }),
    forgetSettings: (keep) =>
      queue.run(async () => {
        let forgot = false
        for (const [botId] of [...feedbackSettings.entries()]) {
          if (keep(botId)) continue
          await feedbackSettings.delete(botId)
          forgot = true
        }
        if (forgot) changed()
      }),
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
