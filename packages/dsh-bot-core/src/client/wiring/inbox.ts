import type { InboxGroupsFace, InboxVisibilityFace } from "../dsh/inbox"
import { hiddenSessions } from "../hidden-sessions"
import { type ManagedGroupSources, managedSessionGroups } from "../managed-groups"
import type { ClientContext } from "../types"

const VISIBILITY_SERVICES = ["inboxVisibility"] as const
const GROUPS_SERVICES = ["inboxGroups"] as const

export function wireInbox(ctx: ClientContext, sources: ManagedGroupSources): void {
  ctx.inject(VISIBILITY_SERVICES, (scope) => {
    const visibility = scope.inboxVisibility as InboxVisibilityFace
    const source = hiddenSessions(sources.bots)
    scope.effect(() => visibility.hide(source), "bot-core: hide bot sessions from the inbox")
  })
  ctx.inject(GROUPS_SERVICES, (scope) => {
    const groups = scope.inboxGroups as InboxGroupsFace
    const source = managedSessionGroups(sources)
    scope.effect(
      () => groups.group(source),
      "bot-core: group managed Workspace sessions in the inbox",
    )
  })
}
