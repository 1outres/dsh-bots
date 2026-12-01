import type { BotManagedSessionsSnapshot } from "../shared/managed-sessions"
import type { Translate } from "./dsh/context"
import type { InboxGroup } from "./dsh/inbox"
import { derive, type Observable } from "./observable"
import { type BotsState, snapshotOf } from "./session-classification"

export interface ManagedGroupSources {
  readonly bots: Observable<BotsState>
  readonly managed: Observable<BotManagedSessionsSnapshot>
  readonly t: Translate
}

const GROUP_PREFIX = "bot-core:"

export function groupsOfManaged(
  bots: BotsState,
  managed: BotManagedSessionsSnapshot,
  t: Translate,
): readonly InboxGroup[] {
  const listed = snapshotOf(bots)?.bots ?? []
  return listed
    .map((bot) => ({
      id: `${GROUP_PREFIX}${bot.id}`,
      label: t("inbox.group", { bot: bot.name }),
      sessionIds: managed.sessions
        .filter((session) => session.botId === bot.id && session.target.kind === "workspace")
        .map((session) => session.sessionId),
    }))
    .filter((group) => group.sessionIds.length > 0)
}

function sameIds(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((id, index) => id === right[index])
}

export function sameGroups(left: readonly InboxGroup[], right: readonly InboxGroup[]): boolean {
  return (
    left.length === right.length &&
    left.every((group, index) => {
      const other = right[index]
      return (
        other !== undefined &&
        group.id === other.id &&
        group.label === other.label &&
        sameIds(group.sessionIds, other.sessionIds)
      )
    })
  )
}

export function managedSessionGroups(
  sources: ManagedGroupSources,
): Observable<readonly InboxGroup[]> {
  return derive(
    [sources.bots, sources.managed],
    (bots, managed) => groupsOfManaged(bots, managed, sources.t),
    sameGroups,
  )
}
