import {
  type FeedbackOccurrenceRecord,
  type FeedbackReportRecord,
  feedbackReportSchema,
} from "../../src/host/feedback/domain"

export const SOURCE = {
  sessionId: "s-main",
  sessionKind: "main",
  version: "0.4.2",
  dshVersion: "0.2.2-rc.5",
  model: { provider: "deepseek", model: "deepseek-v4" },
} as const

export const report = (
  id: string,
  change: Partial<Record<keyof FeedbackReportRecord, unknown>> = {},
): FeedbackReportRecord =>
  feedbackReportSchema.parse({
    id,
    botId: "a",
    botName: "Mia",
    kind: "bug",
    status: "new",
    title: `Report ${id}`,
    tried: "Fill a login form",
    happened: "The tool refused the iframe",
    wanted: "Fill forms inside iframes",
    tools: [],
    connectors: [],
    origin: SOURCE,
    createdAt: 1,
    lastAt: 1,
    occurrences: 1,
    recent: [],
    ...change,
  })

export const occurrence = (
  at: number,
  change: Partial<FeedbackOccurrenceRecord> = {},
): FeedbackOccurrenceRecord => ({ ...SOURCE, at, happened: `again at ${at}`, ...change })
