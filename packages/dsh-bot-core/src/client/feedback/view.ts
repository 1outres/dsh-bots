import {
  type BotFeedbackView,
  FEEDBACK_KINDS,
  FEEDBACK_STATUSES,
  type FeedbackKind,
  type FeedbackStatus,
  type FeedbackSummary,
  isOpenFeedback,
} from "../../shared/feedback"
import type { Translate } from "../types"
import type { Choice, PillTone } from "../ui"

export interface FeedbackFilter {
  readonly bot: string
  readonly status: "open" | "all" | FeedbackStatus
  readonly kind: "all" | FeedbackKind
}

export const DEFAULT_FEEDBACK_FILTER: FeedbackFilter = { bot: "all", status: "open", kind: "all" }

const DETAIL_PREFIX = "report:"

export const feedbackDetail = (reportId: string) => `${DETAIL_PREFIX}${reportId}`

export const reportOfDetail = (detail: string | null): string | undefined =>
  detail?.startsWith(DETAIL_PREFIX) === true ? detail.slice(DETAIL_PREFIX.length) : undefined

const matches = (report: FeedbackSummary, filter: FeedbackFilter) =>
  (filter.bot === "all" || report.bot.botId === filter.bot) &&
  (filter.kind === "all" || report.kind === filter.kind) &&
  (filter.status === "all" ||
    (filter.status === "open" ? isOpenFeedback(report.status) : report.status === filter.status))

export function filterReports(
  reports: readonly FeedbackSummary[],
  filter: FeedbackFilter,
): readonly FeedbackSummary[] {
  return reports
    .filter((report) => matches(report, filter))
    .sort((left, right) => right.lastAt - left.lastAt || (left.id < right.id ? 1 : -1))
}

export const botLabel = (t: Translate, bot: FeedbackSummary["bot"]) =>
  bot.deleted ? `${bot.name} (${t("feedback.deleted")})` : bot.name

export function filterChoices(t: Translate, view: BotFeedbackView) {
  const bots: Choice<string>[] = [{ value: "all", label: t("feedback.filter.allBots") }]
  for (const bot of view.bots) bots.push({ value: bot.botId, label: bot.name })
  for (const report of view.reports) {
    if (bots.some((choice) => choice.value === report.bot.botId)) continue
    bots.push({ value: report.bot.botId, label: botLabel(t, report.bot) })
  }
  const statuses: Choice<FeedbackFilter["status"]>[] = [
    { value: "open", label: t("feedback.filter.open") },
    ...FEEDBACK_STATUSES.map((status) => ({
      value: status,
      label: t(`feedback.status.${status}`),
    })),
    { value: "all", label: t("feedback.filter.allStatuses") },
  ]
  const kinds: Choice<FeedbackFilter["kind"]>[] = [
    { value: "all", label: t("feedback.filter.allKinds") },
    ...FEEDBACK_KINDS.map((kind) => ({ value: kind, label: t(`feedback.kind.${kind}`) })),
  ]
  return { bots, statuses, kinds }
}

const TONES: Readonly<Record<FeedbackStatus, PillTone>> = {
  new: "warning",
  acknowledged: "idle",
  done: "success",
  wontfix: "idle",
}

export const statusTone = (status: FeedbackStatus): PillTone => TONES[status]

export function reportQueryKey(view: BotFeedbackView, reportId: string): string | null {
  const listed = view.reports.find((report) => report.id === reportId)
  return listed === undefined ? null : `${reportId}:${listed.lastAt}:${listed.status}`
}

export const timesText = (t: Translate, count: number) =>
  count === 1 ? t("feedback.times.one") : t("feedback.times", { count })
