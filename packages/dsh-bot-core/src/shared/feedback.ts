export const FEEDBACK_KINDS = ["bug", "missing", "friction", "idea"] as const

export type FeedbackKind = (typeof FEEDBACK_KINDS)[number]

export const OPEN_FEEDBACK_STATUSES = ["new", "acknowledged"] as const

export const CLOSED_FEEDBACK_STATUSES = ["done", "wontfix"] as const

export const FEEDBACK_STATUSES = [...OPEN_FEEDBACK_STATUSES, ...CLOSED_FEEDBACK_STATUSES] as const

export type OpenFeedbackStatus = (typeof OPEN_FEEDBACK_STATUSES)[number]

export type ClosedFeedbackStatus = (typeof CLOSED_FEEDBACK_STATUSES)[number]

export type FeedbackStatus = OpenFeedbackStatus | ClosedFeedbackStatus

export const isFeedbackStatus = (value: unknown): value is FeedbackStatus =>
  (FEEDBACK_STATUSES as readonly unknown[]).includes(value)

export const isFeedbackKind = (value: unknown): value is FeedbackKind =>
  (FEEDBACK_KINDS as readonly unknown[]).includes(value)

export const isOpenFeedback = (status: FeedbackStatus): status is OpenFeedbackStatus =>
  (OPEN_FEEDBACK_STATUSES as readonly FeedbackStatus[]).includes(status)

export const FEEDBACK_SESSION_KINDS = ["main", "web", "delegated", "schedule"] as const

export type FeedbackSessionKind = (typeof FEEDBACK_SESSION_KINDS)[number]

export const isFeedbackSessionKind = (kind: string): kind is FeedbackSessionKind =>
  (FEEDBACK_SESSION_KINDS as readonly string[]).includes(kind)

export const offersFeedback = (enabled: boolean, sessionKind: string): boolean =>
  enabled && isFeedbackSessionKind(sessionKind)

export const FEEDBACK_LIMITS = {
  title: 120,
  text: 2000,
  names: 10,
  openPerBot: 50,
  newPerSession: 5,
  appendsPerSession: 3,
  recent: 10,
  closedPerBot: 200,
} as const

export const FEEDBACK_NAME_PATTERN = /^[A-Za-z0-9_.:-]{1,64}$/

export interface FeedbackModel {
  readonly provider: string
  readonly model: string
}

export interface FeedbackSourceView {
  readonly sessionId: string
  readonly sessionKind: FeedbackSessionKind
  readonly version: string
  readonly dshVersion: string
  readonly model: FeedbackModel
}

export interface FeedbackOccurrenceView extends FeedbackSourceView {
  readonly at: number
  readonly happened: string
  readonly workaround?: string
}

export interface FeedbackBotRef {
  readonly botId: string
  readonly name: string
  readonly deleted: boolean
}

export interface FeedbackSummary {
  readonly id: string
  readonly bot: FeedbackBotRef
  readonly kind: FeedbackKind
  readonly status: FeedbackStatus
  readonly title: string
  readonly occurrences: number
  readonly createdAt: number
  readonly lastAt: number
  readonly sessionKind: FeedbackSessionKind
}

export interface FeedbackReportView {
  readonly id: string
  readonly bot: FeedbackBotRef
  readonly kind: FeedbackKind
  readonly status: FeedbackStatus
  readonly title: string
  readonly tried: string
  readonly happened: string
  readonly workaround?: string
  readonly wanted: string
  readonly tools: readonly string[]
  readonly connectors: readonly string[]
  readonly origin: FeedbackSourceView
  readonly createdAt: number
  readonly lastAt: number
  readonly occurrences: number
  readonly recent: readonly FeedbackOccurrenceView[]
  readonly statusAt?: number
}

export interface FeedbackBotView {
  readonly botId: string
  readonly name: string
  readonly enabled: boolean
  readonly open: number
}

export interface FeedbackWorkspaceView {
  readonly workspaceId: string
  readonly title: string
  readonly path: string
  readonly enabled: boolean
}

export interface BotFeedbackView {
  readonly enabled: boolean
  readonly bots: readonly FeedbackBotView[]
  readonly workspaces: readonly FeedbackWorkspaceView[]
  readonly reports: readonly FeedbackSummary[]
}

export interface BotFeedbackApi {
  watch(signal?: AbortSignal): AsyncIterable<BotFeedbackView>
  report(reportId: string): Promise<FeedbackReportView>
  setFeatureEnabled(enabled: boolean): Promise<BotFeedbackView>
  setEnabled(botId: string, enabled: boolean): Promise<BotFeedbackView>
  setWorkspaceEnabled(workspaceId: string, enabled: boolean): Promise<BotFeedbackView>
  setStatus(reportId: string, status: FeedbackStatus): Promise<BotFeedbackView>
  deleteReport(reportId: string): Promise<BotFeedbackView>
}
