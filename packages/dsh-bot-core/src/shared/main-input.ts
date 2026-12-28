import type { BotDeliveryMode } from "./bots"

export type MainInputActivity = "idle" | "running"

export type MainInputMode = BotDeliveryMode

export interface MainInputImageLimits {
  readonly mediaTypes: readonly string[]
  readonly maxImageBytes: number
  readonly maxImagesPerMessage: number
  readonly maxMessageImageBytes: number
}

export interface MainInputLimits {
  readonly maxCount: number
  readonly maxFileBytes: number
  readonly maxMessageBytes: number
  readonly chunkBytes: number
  readonly images?: MainInputImageLimits
}

export interface MainInputState {
  readonly botId: string
  readonly mainSessionId?: string
  readonly activity: MainInputActivity
  readonly limits: MainInputLimits
}

export type BotInputFailureCode =
  | "closed"
  | "empty"
  | "no-main-session"
  | "too-many-attachments"
  | "too-many-images"
  | "too-large"
  | "too-large-total"
  | "unreadable"
  | "environment-unavailable"
  | "save-failed"
  | "rejected"
  | "vm-updating"
  | "preset-unavailable"

export type MainInputFailureCode =
  | BotInputFailureCode
  | "not-owner"
  | "unknown-bot"
  | "unknown-attachment"
  | "incomplete-attachment"
  | "unknown-pending"
  | "stop-failed"

export interface BotInputFailureValues {
  readonly closed: Record<never, never>
  readonly empty: Record<never, never>
  readonly "no-main-session": Record<never, never>
  readonly "too-many-attachments": { readonly limit: number }
  readonly "too-many-images": { readonly limit: number }
  readonly "too-large": { readonly name: string; readonly bytes: number; readonly limit: number }
  readonly "too-large-total": { readonly bytes: number; readonly limit: number }
  readonly unreadable: { readonly name: string }
  readonly "environment-unavailable": Record<never, never>
  readonly "save-failed": Record<never, never>
  readonly rejected: Record<never, never>
  readonly "vm-updating": Record<never, never>
  readonly "preset-unavailable": { readonly problem: string }
}

export type MainInputFailureValues = BotInputFailureValues & {
  readonly "not-owner": Record<never, never>
  readonly "unknown-bot": Record<never, never>
  readonly "unknown-attachment": Record<never, never>
  readonly "incomplete-attachment": { readonly name: string }
  readonly "unknown-pending": Record<never, never>
  readonly "stop-failed": Record<never, never>
}

export type BotInputFailure = {
  readonly [Code in BotInputFailureCode]: {
    readonly code: Code
    readonly message: string
    readonly values: BotInputFailureValues[Code]
  }
}[BotInputFailureCode]

export type MainInputFailure = {
  readonly [Code in MainInputFailureCode]: {
    readonly code: Code
    readonly message: string
    readonly values: MainInputFailureValues[Code]
  }
}[MainInputFailureCode]

const RETRYABLE_FAILURE: Readonly<Record<MainInputFailureCode, boolean>> = {
  "not-owner": false,
  "unknown-bot": false,
  "no-main-session": false,
  closed: false,
  empty: false,
  "too-many-attachments": false,
  "too-many-images": false,
  "too-large": false,
  "too-large-total": false,
  "unknown-attachment": true,
  "incomplete-attachment": true,
  "unknown-pending": false,
  "stop-failed": true,
  unreadable: false,
  "environment-unavailable": true,
  "save-failed": true,
  rejected: false,
  "vm-updating": false,
  "preset-unavailable": false,
}

export const isRetryableFailure = (code: MainInputFailureCode): boolean => RETRYABLE_FAILURE[code]

export interface MainStageRequest {
  readonly draft: string
  readonly name: string
  readonly mediaType?: string
  readonly bytes: number
}

export type MainStageResult =
  | { readonly staged: true; readonly attachmentId: string }
  | { readonly staged: false; readonly failure: MainInputFailure }

export type MainAppendResult =
  | { readonly appended: true; readonly received: number; readonly complete: boolean }
  | { readonly appended: false; readonly failure: MainInputFailure }

export interface MainInputSubmission {
  readonly requestId: string
  readonly text: string
  readonly attachments: readonly string[]
}

export type MainSendResult =
  | { readonly sent: true; readonly sessionId: string; readonly mode: MainInputMode }
  | { readonly sent: false; readonly failure: MainInputFailure }

export type MainStopResult =
  | { readonly ok: true; readonly outcome: "stopped" | "idle" }
  | { readonly ok: false; readonly failure: MainInputFailure }

export type MainPendingResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly failure: MainInputFailure }

export interface BotMainInputApi {
  watch(botId: string, signal?: AbortSignal): AsyncIterable<MainInputState>
  stage(botId: string, request: MainStageRequest): Promise<MainStageResult>
  append(
    botId: string,
    attachmentId: string,
    offset: number,
    data: string,
  ): Promise<MainAppendResult>
  discard(botId: string, attachmentId: string): Promise<{ readonly discarded: boolean }>
  send(botId: string, submission: MainInputSubmission): Promise<MainSendResult>
  stop(botId: string, requestId: string): Promise<MainStopResult>
  readPending(botId: string, itemId: string): Promise<MainPendingResult>
  discardPending(botId: string, itemId: string): Promise<MainPendingResult>
}
