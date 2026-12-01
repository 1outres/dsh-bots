import { muteBotSessions } from "../../shared/notify-mute"
import { hiddenSessions } from "../hidden-sessions"
import type { Observable } from "../observable"
import type { BotsState } from "../session-classification"
import type { ClientContext } from "../types"

export function wireNotifyMute(ctx: ClientContext, bots: Observable<BotsState>): void {
  muteBotSessions(ctx, hiddenSessions(bots))
}
