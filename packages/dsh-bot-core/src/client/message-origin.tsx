import { botOfUserSource } from "../shared/bot-principal"
import { useObservable } from "./hooks"
import type { Observable } from "./observable"
import { type BotsState, snapshotOf } from "./session-classification"
import type { Translate } from "./types"

export interface MessageOriginOwner {
  readonly source: unknown
  readonly kind: string
}

export interface MessageOriginFace {
  readonly bots: Observable<BotsState>
}

export interface MessageOriginProps extends MessageOriginFace {
  readonly matched: string
  readonly t: Translate
}

export function messageBotOf(owner: MessageOriginOwner): string | null {
  if (owner.kind !== "user") return null
  return botOfUserSource(owner.source) ?? null
}

export function MessageOrigin({ matched, t, bots }: MessageOriginProps) {
  const bot = snapshotOf(useObservable(bots))?.bots.find((item) => item.id === matched)
  if (bot === undefined) return null
  const label = t("chat.messageFrom", { bot: bot.name })
  return (
    <span className="dshb-message-origin" title={label}>
      {label}
    </span>
  )
}
