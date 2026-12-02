import {
  FEEDBACK_STATUSES,
  type FeedbackBotRef,
  type FeedbackReportView,
  type FeedbackSummary,
} from "../../shared/feedback"
import type { FeedbackReportRecord } from "./domain"

export interface FeedbackBot {
  readonly id: string
  readonly name: string
}

export type FeedbackBotNames = ReadonlyMap<string, string>

export const STATUS_CHOICES = `status must be one of ${FEEDBACK_STATUSES.join(", ")}`

export const botNamesOf = (bots: readonly FeedbackBot[]): FeedbackBotNames =>
  new Map(bots.map((bot) => [bot.id, bot.name]))

export const newestFirst = (left: FeedbackReportRecord, right: FeedbackReportRecord) =>
  right.lastAt - left.lastAt || (left.id < right.id ? 1 : -1)

export function botRefOf(names: FeedbackBotNames, record: FeedbackReportRecord): FeedbackBotRef {
  const name = names.get(record.botId)
  return name === undefined
    ? { botId: record.botId, name: record.botName, deleted: true }
    : { botId: record.botId, name, deleted: false }
}

export function summaryOf(names: FeedbackBotNames, record: FeedbackReportRecord): FeedbackSummary {
  return {
    id: record.id,
    bot: botRefOf(names, record),
    kind: record.kind,
    status: record.status,
    title: record.title,
    occurrences: record.occurrences,
    createdAt: record.createdAt,
    lastAt: record.lastAt,
    sessionKind: record.origin.sessionKind,
  }
}

export function reportViewOf(
  names: FeedbackBotNames,
  record: FeedbackReportRecord,
): FeedbackReportView {
  const { botId: _botId, botName: _botName, ...rest } = record
  return { ...rest, bot: botRefOf(names, record) }
}
