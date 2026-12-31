import type { PhoneCommand, PhoneView } from "../shared/pool"
import type { MessageKey } from "./i18n"

export interface PanelBot {
  readonly botId: string
  readonly exit: boolean
}

export type QuestionKey = Extract<MessageKey, `confirm.${string}`>

export function questionsOf(
  phone: PhoneView,
  { botId, exit }: PanelBot,
  action: PhoneCommand,
): readonly QuestionKey[] {
  switch (action) {
    case "release":
    case "erase":
    case "break":
    case "retire":
    case "detach":
      return [`confirm.${action}`]
    case "assign":
      return [
        ...(phone.stage === "kept" && phone.botId !== botId ? (["confirm.assign"] as const) : []),
        ...(exit ? (["confirm.trust"] as const) : []),
      ]
    case "ready":
    case "unreserve":
    case "route":
    case "restore":
      return []
  }
}
