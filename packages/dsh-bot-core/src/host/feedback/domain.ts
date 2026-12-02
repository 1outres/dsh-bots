import { z } from "zod"
import {
  CLOSED_FEEDBACK_STATUSES,
  FEEDBACK_KINDS,
  OPEN_FEEDBACK_STATUSES,
} from "../../shared/feedback"
import { WORKING_SESSION_KINDS } from "../../shared/sessions"

const modelSchema = z.object({ provider: z.string().min(1), model: z.string().min(1) })

const sourceSchema = z.object({
  sessionId: z.string().min(1),
  sessionKind: z.enum(WORKING_SESSION_KINDS),
  version: z.string().min(1),
  dshVersion: z.string().min(1),
  model: modelSchema,
})

const occurrenceSchema = sourceSchema.extend({
  at: z.number().int().nonnegative(),
  happened: z.string().min(1),
  workaround: z.string().optional(),
})

const reportFields = {
  id: z.string().min(1),
  botId: z.string().min(1),
  botName: z.string().min(1),
  kind: z.enum(FEEDBACK_KINDS),
  title: z.string().min(1),
  tried: z.string().min(1),
  happened: z.string().min(1),
  workaround: z.string().optional(),
  wanted: z.string().min(1),
  tools: z.array(z.string()),
  connectors: z.array(z.string()),
  origin: sourceSchema,
  createdAt: z.number().int().nonnegative(),
  lastAt: z.number().int().nonnegative(),
  occurrences: z.number().int().positive(),
  recent: z.array(occurrenceSchema),
}

const openReportSchema = z.object({
  ...reportFields,
  status: z.enum(OPEN_FEEDBACK_STATUSES),
  statusAt: z.number().int().nonnegative().optional(),
})

const closedReportSchema = z.object({
  ...reportFields,
  status: z.enum(CLOSED_FEEDBACK_STATUSES),
  statusAt: z.number().int().nonnegative(),
})

export const feedbackReportSchema = z.union([openReportSchema, closedReportSchema])

export const feedbackSettingsSchema = z.object({ enabled: z.literal(true) })

export const feedbackFeatureSchema = z.object({ enabled: z.literal(true) })

export const feedbackWorkspaceSchema = z.object({ enabled: z.literal(true) })

export const FEEDBACK_FEATURE_KEY = "feedback"

export type FeedbackSourceRecord = z.infer<typeof sourceSchema>
export type FeedbackOccurrenceRecord = z.infer<typeof occurrenceSchema>
export type OpenFeedbackReport = z.infer<typeof openReportSchema>
export type ClosedFeedbackReport = z.infer<typeof closedReportSchema>
export type FeedbackReportRecord = z.infer<typeof feedbackReportSchema>
export type FeedbackSettingsRecord = z.infer<typeof feedbackSettingsSchema>
export type FeedbackFeatureRecord = z.infer<typeof feedbackFeatureSchema>
export type FeedbackWorkspaceRecord = z.infer<typeof feedbackWorkspaceSchema>

export const isClosedReport = (report: FeedbackReportRecord): report is ClosedFeedbackReport =>
  (CLOSED_FEEDBACK_STATUSES as readonly string[]).includes(report.status)

export const FEEDBACK_DOMAIN = {
  name: "dsh_bot_feedback",
  version: 1,
  compatibleVersions: [],
  invalidRecords: "backup-and-skip",
  tables: {
    reports: { valueSchema: feedbackReportSchema },
    settings: { valueSchema: feedbackSettingsSchema },
    feature: { valueSchema: feedbackFeatureSchema },
    workspaces: { valueSchema: feedbackWorkspaceSchema },
  },
} as const
