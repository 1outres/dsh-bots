import type { ConnectorActionView } from "./approvals"

export interface MainTimelinePosition {
  readonly sessionId: string
  readonly seq: number
}

export type MainMessageAuthor =
  | { readonly kind: "web" }
  | {
      readonly kind: "channel"
      readonly channel: string
      readonly place: string
      readonly name: string
      readonly handle: string
      readonly owner: boolean
      readonly bot: boolean
    }

export interface MainTimelineImage {
  readonly attachmentId: string
  readonly mediaType: string
  readonly bytes: number
  readonly width: number
  readonly height: number
  readonly name?: string
}

export interface MainTimelineFile {
  readonly name: string
  readonly size: string
  readonly path?: string
}

export interface MainPresentedFile {
  readonly path: string
  readonly name: string
  readonly description?: string
}

interface MainTimelineEntry extends MainTimelinePosition {
  readonly id: string
  readonly at: number
}

export interface MainPersonMessage extends MainTimelineEntry {
  readonly kind: "person"
  readonly author: MainMessageAuthor
  readonly text: string
  readonly images: readonly MainTimelineImage[]
  readonly files: readonly MainTimelineFile[]
  readonly requestId?: string
}

export interface MainUndelivered {
  readonly channel: string
  readonly message: string
  readonly at: number
}

export interface MainBotReply extends MainTimelineEntry {
  readonly kind: "reply"
  readonly text: string
  readonly interrupted: boolean
  readonly undelivered: readonly MainUndelivered[]
}

export interface MainPresentedFiles extends MainTimelineEntry {
  readonly kind: "presented"
  readonly files: readonly MainPresentedFile[]
}

export interface MainTurnOutcome extends MainTimelineEntry {
  readonly kind: "turn"
  readonly outcome:
    | { readonly kind: "failed"; readonly code: string; readonly message: string }
    | { readonly kind: "stopped"; readonly by: "user" | "system" }
}

export const MAIN_NOTICE_KINDS = [
  "schedule",
  "connector",
  "connector-event",
  "heartbeat",
  "session",
  "space",
  "peer",
  "file",
  "notes",
  "skills",
] as const

export type MainNoticeKind = (typeof MAIN_NOTICE_KINDS)[number]

export const MAIN_SCHEDULE_STAGES = [
  "run",
  "separate-run",
  "result",
  "failed",
  "quiet",
  "nothing",
  "recovered",
] as const

export type MainScheduleStage = (typeof MAIN_SCHEDULE_STAGES)[number]

export const MAIN_CONNECTOR_OUTCOMES = [
  "ran",
  "failed",
  "interrupted",
  "rejected",
  "expired",
  "dropped",
] as const

export type MainConnectorOutcome = (typeof MAIN_CONNECTOR_OUTCOMES)[number]

export const MAIN_SESSION_STAGES = [
  "completed",
  "failed",
  "cancelled",
  "goal-complete",
  "goal-blocked",
  "waiting",
  "released",
] as const

export type MainSessionStage = (typeof MAIN_SESSION_STAGES)[number]

export const MAIN_PEER_STAGES = [
  "message",
  "reply",
  "undelivered",
  "pair-paused",
  "group-paused",
] as const

export type MainPeerStage = (typeof MAIN_PEER_STAGES)[number]

export type MainNoticeDetail =
  | { readonly kind: "schedule"; readonly name: string; readonly stage: MainScheduleStage }
  | {
      readonly kind: "connector"
      readonly tool: string
      readonly title: string
      readonly outcome: MainConnectorOutcome
    }
  | {
      readonly kind: "connector-event"
      readonly connectors: readonly string[]
      readonly count: number
    }
  | { readonly kind: "heartbeat"; readonly events: number; readonly file: boolean }
  | { readonly kind: "session"; readonly label?: string; readonly stage: MainSessionStage }
  | { readonly kind: "space"; readonly title: string; readonly count: number }
  | { readonly kind: "peer"; readonly stage: MainPeerStage; readonly name: string }
  | { readonly kind: "peer-undelivered"; readonly count: number }
  | { readonly kind: "file"; readonly count: number }
  | { readonly kind: "notes"; readonly titles: readonly string[] }

export interface MainNotice extends MainTimelineEntry {
  readonly kind: "notice"
  readonly notice: MainNoticeKind
  readonly detail?: MainNoticeDetail
}

export interface MainQuestionOption {
  readonly label: string
  readonly description?: string
}

export interface MainQuestionPrompt {
  readonly id: string
  readonly header?: string
  readonly question: string
  readonly options: readonly MainQuestionOption[]
  readonly multiSelect: boolean
}

export interface MainBotQuestion extends MainTimelineEntry {
  readonly kind: "question"
  readonly callId: string
  readonly questions: readonly MainQuestionPrompt[]
}

export interface MainQuestionAnswerPart {
  readonly id: string
  readonly selected: readonly string[]
  readonly custom?: string
}

export type MainAnswerAuthor =
  | { readonly kind: "web" }
  | { readonly kind: "channel"; readonly channel: string }

export type MainAnswerOutcome =
  | {
      readonly kind: "answered"
      readonly answers: readonly MainQuestionAnswerPart[]
      readonly author?: MainAnswerAuthor
    }
  | { readonly kind: "unanswered"; readonly message: string }

export interface MainQuestionAnswer extends MainTimelineEntry {
  readonly kind: "answer"
  readonly callId: string
  readonly outcome: MainAnswerOutcome
}

export interface MainApproval extends MainTimelineEntry {
  readonly kind: "approval"
  readonly action: ConnectorActionView
}

export interface MainTurnActivity extends MainTimelineEntry {
  readonly kind: "activity"
  readonly turn: number
  readonly startedAt: number
  readonly endedAt: number
  readonly waitingMs: number
  readonly toolCalls: number
}

export type MainTimelineItem =
  | MainPersonMessage
  | MainBotReply
  | MainPresentedFiles
  | MainTurnOutcome
  | MainNotice
  | MainBotQuestion
  | MainQuestionAnswer
  | MainApproval
  | MainTurnActivity

export type MainTimelineCursor = MainTimelinePosition

export interface MainRunningTurn {
  readonly sessionId: string
  readonly turn: number
  readonly startedAt: number
  readonly silent: boolean
}

export type MainPendingMode = "steer" | "queue"

export interface MainPendingMessage {
  readonly id: string
  readonly sessionId: string
  readonly at: number
  readonly mode: MainPendingMode
  readonly author: MainMessageAuthor
  readonly text: string
  readonly images: readonly MainTimelineImage[]
  readonly files: readonly MainTimelineFile[]
  readonly requestId?: string
}

export type MainTimelineFrame =
  | {
      readonly kind: "start"
      readonly mainSessionId: string
      readonly items: readonly MainTimelineItem[]
      readonly earlier?: MainTimelineCursor
      readonly running?: MainRunningTurn
      readonly pending: readonly MainPendingMessage[]
    }
  | {
      readonly kind: "resume"
      readonly mainSessionId: string
      readonly items: readonly MainTimelineItem[]
      readonly updated: readonly MainTimelineItem[]
      readonly running?: MainRunningTurn
      readonly pending: readonly MainPendingMessage[]
    }
  | {
      readonly kind: "next"
      readonly mainSessionId: string
      readonly items: readonly MainTimelineItem[]
      readonly updated: readonly MainTimelineItem[]
      readonly running?: MainRunningTurn
      readonly pending: readonly MainPendingMessage[]
    }

export interface MainTimelinePage {
  readonly items: readonly MainTimelineItem[]
  readonly earlier?: MainTimelineCursor
}

export interface MainTimelineImageData {
  readonly mediaType: string
  readonly data: string
}

export const MAIN_TIMELINE_PAGE = 40
export const MAIN_TIMELINE_UNREAD_PAGE = 200

export interface BotMainViewApi {
  watch(
    botId: string,
    cursor?: MainTimelineCursor,
    signal?: AbortSignal,
  ): AsyncIterable<MainTimelineFrame>
  page(botId: string, before: MainTimelineCursor, signal?: AbortSignal): Promise<MainTimelinePage>
  image(
    botId: string,
    sessionId: string,
    attachmentId: string,
    signal?: AbortSignal,
  ): Promise<MainTimelineImageData>
}
