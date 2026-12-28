export type InquiryTone = "neutral" | "allow" | "deny"

export interface InquiryChoiceView {
  readonly id: string
  readonly label: string
  readonly tone: InquiryTone
}

export interface InquiryOriginView {
  readonly surface: string
  readonly who?: string
}

export type InquiryStateView =
  | { readonly state: "open" }
  | {
      readonly state: "answered"
      readonly choice: string
      readonly origin: InquiryOriginView
      readonly at: number
    }
  | { readonly state: "expired"; readonly at: number }
  | { readonly state: "withdrawn"; readonly at: number }

export interface ChannelInquiryView {
  readonly id: string
  readonly title: string
  readonly body: string
  readonly choices: readonly InquiryChoiceView[]
  readonly connector?: string
  readonly account?: string
  readonly createdAt: number
  readonly updatedAt: number
  readonly expiresAt: number
  readonly status: InquiryStateView
}

export type InquiryAnswerRefusal =
  | "closing"
  | "not-approver"
  | "not-found"
  | "closed"
  | "unknown-choice"
  | "no-owner"

export type InquiryAnswerResult =
  | { readonly accepted: true; readonly inquiry: ChannelInquiryView }
  | { readonly accepted: false; readonly reason: "closed"; readonly inquiry: ChannelInquiryView }
  | {
      readonly accepted: false
      readonly reason: Exclude<InquiryAnswerRefusal, "closed">
    }

export type BotPendingInquiriesResult =
  | { readonly ok: true; readonly inquiries: readonly ChannelInquiryView[] }
  | { readonly ok: false; readonly reason: "not-approver" | "closed" }

export interface BotInquiriesSnapshot {
  readonly botId: string
  readonly inquiries: readonly ChannelInquiryView[]
}

export interface BotInquiriesApi {
  watch(botId: string, signal?: AbortSignal): AsyncIterable<BotInquiriesSnapshot>
  watchWaiting(signal?: AbortSignal): AsyncIterable<InquiryWaitingSnapshot>
  answer(botId: string, inquiryId: string, choice: string): Promise<InquiryAnswerResult>
}

export interface InquiryWaitingSnapshot {
  readonly waiting: Readonly<Record<string, number>>
}
