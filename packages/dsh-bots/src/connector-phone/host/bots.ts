import type { Bot } from "@loutres/dsh-bot-core"
import type { ConnectorHub } from "@loutres/dsh-connectors/contract"
import { PHONE_CONNECTOR_ID } from "../shared/connector"
import type { PhoneBots } from "./desk"

export function phoneBots(
  bot: Pick<Bot, "bots" | "botIds">,
  hub: Pick<ConnectorHub, "targets" | "entries">,
): PhoneBots {
  return {
    list() {
      const names = new Map(bot.bots().map((view) => [view.id, view.name]))
      return bot.botIds().map((id) => ({ id, name: names.get(id) ?? id }))
    },
    on(botId) {
      const target = hub.targets().find((view) => view.kind === "bot" && view.id === botId)
      if (target === undefined) return false
      return hub.entries
        .resolve({ kind: target.kind, id: target.id })
        .entries.some((item) => item.active && item.entry.connector === PHONE_CONNECTOR_ID)
    },
  }
}
