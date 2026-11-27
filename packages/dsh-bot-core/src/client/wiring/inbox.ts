import type { InboxVisibilityFace } from "../dsh/inbox"
import { hiddenSessions } from "../hidden-sessions"
import type { Observable } from "../observable"
import type { BotsState } from "../session-classification"
import type { ClientContext } from "../types"

const INBOX_SERVICES = ["inboxVisibility"] as const

export function wireInbox(ctx: ClientContext, bots: Observable<BotsState>): void {
  ctx.inject(INBOX_SERVICES, (scope) => {
    const visibility = scope.inboxVisibility as InboxVisibilityFace
    const source = hiddenSessions(bots)
    scope.effect(() => visibility.hide(source), "bot-core: hide bot sessions from the inbox")
  })
}
