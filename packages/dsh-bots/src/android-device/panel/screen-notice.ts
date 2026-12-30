import type { MessageKey } from "./i18n"
import type { ScreenState } from "./screen-session"

export const LATE_AFTER_MS = 8_000

type NoticeKey = Extract<MessageKey, `screen.${string}`> extends `screen.${infer Key}` ? Key : never

export interface ScreenNotice {
  readonly key: NoticeKey
  readonly spoken: NoticeKey
  readonly tone: "live" | "warning" | "off"
  readonly params: Readonly<Record<string, number>>
  readonly detail: string | null
  readonly dim: boolean
  readonly reconnect: boolean
}

const notice = (
  key: NoticeKey,
  tone: ScreenNotice["tone"],
  rest: Partial<ScreenNotice> = {},
): ScreenNotice => ({
  key,
  spoken: key,
  tone,
  params: {},
  detail: null,
  dim: tone !== "live",
  reconnect: false,
  ...rest,
})

function cutOff({ retryAt, failure }: ScreenState, now: number): ScreenNotice {
  const rest = { detail: failure, reconnect: true }
  if (retryAt === null) return notice("disconnected", "off", rest)
  const seconds = Math.max(0, Math.ceil((retryAt - now) / 1_000))
  return notice("reconnecting", "off", { ...rest, spoken: "disconnected", params: { seconds } })
}

export function screenNotice(state: ScreenState, now: number): ScreenNotice {
  const { status, absent, trouble, frame, heardAt } = state
  if (status === "disconnected") return cutOff(state, now)
  if (status === "paused") return notice("paused", "off")
  if (status === "connecting") return notice("connecting", "off")
  if (trouble !== null) return notice("trouble", "warning", { detail: trouble })
  if (absent !== null) {
    return absent.state === "blocked"
      ? notice(`blocked.${absent.reason}`, "warning", { detail: absent.detail })
      : notice(absent.state, "off")
  }
  if (frame === null) return notice("connecting", "off")
  const silent = now - heardAt
  if (silent <= LATE_AFTER_MS) return notice("live", "live")
  const params = { seconds: Math.floor(silent / 1_000) }
  return notice("late", "warning", { spoken: "delayed", params })
}
