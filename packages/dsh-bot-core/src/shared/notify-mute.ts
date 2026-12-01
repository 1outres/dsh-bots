export const NOTIFY_MUTE_SERVICE = "notifyMute"

export type NoticeKind = "approval" | "question" | "plan-review" | "completion"

export const BOT_MUTED_NOTICE_KINDS: readonly NoticeKind[] = [
  "question",
  "plan-review",
  "completion",
]

export interface SessionIdsSnapshot {
  getSnapshot(): ReadonlySet<string>
}

export interface NotifyMuteRule {
  readonly sessions: SessionIdsSnapshot
  readonly kinds: readonly NoticeKind[]
}

export interface NotifyMuteFace {
  mute(rule: NotifyMuteRule): () => void
}

export interface NotifyMuteScope {
  readonly notifyMute: NotifyMuteFace
  effect(effect: () => () => void, label?: string): void
}

export interface NotifyMuteHost {
  inject(deps: readonly string[], callback: (scope: unknown) => void): unknown
}

export const MUTE_LABEL = "bot-core: mute bot session notifications"

export function muteBotSessions(host: NotifyMuteHost, sessions: SessionIdsSnapshot): void {
  host.inject([NOTIFY_MUTE_SERVICE], (child) => {
    const scope = child as NotifyMuteScope
    scope.effect(
      () => scope.notifyMute.mute({ sessions, kinds: BOT_MUTED_NOTICE_KINDS }),
      MUTE_LABEL,
    )
  })
}
