import type { MainTimelinePosition } from "./main-view"

export interface BotUnreadStart extends MainTimelinePosition {
  readonly id: string
}

export interface BotReadingReady {
  readonly state: "ready"
  readonly revision: number
  readonly manual: boolean
  readonly unread: number
  readonly first?: BotUnreadStart
  readonly canMarkUnread: boolean
}

export type BotReadingView =
  | { readonly state: "loading" }
  | { readonly state: "failed" }
  | BotReadingReady

export interface BotReadingSnapshot {
  readonly bots: Readonly<Record<string, BotReadingView>>
}

export interface BotReadingApi {
  watch(signal?: AbortSignal): AsyncIterable<BotReadingSnapshot>
  acknowledge(botId: string, through: MainTimelinePosition, revision: number): Promise<void>
  markRead(botId: string): Promise<void>
  markUnread(botId: string): Promise<void>
}
