import type { ConnectorHub } from "@loutres/dsh-connectors/contract"
import type { BotToolOffer } from "../../internal"
import type { BotSessionKind } from "../../shared/sessions"
import { CONNECTOR_SESSION_KINDS } from "../../shared/target"
import type { BotTargetSurfaces } from "./surface"

export function connectorToolOffers(
  hub: Pick<ConnectorHub, "entries">,
  surfaces: BotTargetSurfaces,
  botId: string,
): readonly BotToolOffer[] {
  const resolved = hub.entries.resolve({ kind: "bot", id: botId })
  const familyByEntry = new Map(
    resolved.entries.map((item) => [item.entry.id, item.entry.connector ?? item.entry.source]),
  )
  const namesOf = (sessionClass: string) =>
    new Set(surfaces.tools(botId, sessionClass).map((tool) => tool.name))
  const main = namesOf("main")
  const working = namesOf("working")
  const bot = namesOf("bot")
  return surfaces.tools(botId).map((tool) => {
    const sessions: readonly BotSessionKind[] = bot.has(tool.name)
      ? CONNECTOR_SESSION_KINDS.bot
      : working.has(tool.name)
        ? CONNECTOR_SESSION_KINDS.working
        : main.has(tool.name)
          ? CONNECTOR_SESSION_KINDS.main
          : []
    const family =
      familyByEntry.get(tool.entry) ??
      (tool.name.startsWith("connector_pending_")
        ? "connector_pending"
        : (tool.name.split("_")[0] ?? tool.name))
    return { family, name: tool.name, sessions }
  })
}
