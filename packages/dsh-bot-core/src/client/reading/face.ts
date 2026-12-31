import type { MainTimelinePosition } from "../../shared/main-view"
import type { SessionStatus } from "../dsh/session"
import type { Observable } from "../observable"
import type { Attention } from "./attention"
import type { ReadingState } from "./state"

export interface ReadingFace {
  readonly state: Observable<ReadingState>
  readonly unread: Observable<Readonly<Record<string, number>>>
  readonly sessionStatus: Observable<ReadonlyMap<string, SessionStatus>>
  readonly attention: Observable<Attention>
  markRead(botId: string): Promise<void>
  markUnread(botId: string): Promise<void>
  acknowledge(botId: string, through: MainTimelinePosition, revision: number): Promise<void>
  following(botId: string, following: boolean): void
}
