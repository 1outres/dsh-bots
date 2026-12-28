import type {
  ConnectorHub,
  ConnectorText,
  ResolvedEntry,
  SwitchRefusal,
} from "@loutres/dsh-connectors/contract"
import type { BotSettingsArea } from "../../../settings-contract"
import type { BotChannelText } from "../../../shared/channels"
import type { BotSettingEntry } from "../../../shared/settings"
import type { InboxDeliveries } from "../../inbox/deliveries"
import type { SettingsAreaSource } from "../catalog"
import { APPLIED, BOT_SETTINGS_PLACE, placeIn, refused } from "./common"
import { nextOverride, overrideChanged, planConnectorChanges } from "./connector-changes"
import { enabledEntry, eventsEntry, fieldEntry, toolEntry } from "./connector-entries"

export interface ConnectorAreasDeps {
  readonly hub: Pick<ConnectorHub, "entries">
  readonly bots: () => readonly string[]
  readonly deliveries: Pick<InboxDeliveries, "of" | "set">
}

const CONNECTORS: BotChannelText = { en: "Connectors", ja: "コネクター" }

const targetOf = (botId: string) => ({ kind: "bot", id: botId }) as const

function refusalText(refusal: SwitchRefusal): string {
  switch (refusal.kind) {
    case "invalid-values":
      return refusal.problem.en
    case "blocked":
      return `the connector cannot be switched on now: ${JSON.stringify(refusal.blocks)}`
    case "required":
      return `the connector is needed by: ${refusal.connectors.join(", ")}`
    case "not-found":
    case "not-visible":
      return `the connector entry "${refusal.entry}" is not available here (${refusal.kind})`
  }
}

function connectorArea(
  connector: string,
  name: ConnectorText,
  deps: ConnectorAreasDeps,
): BotSettingsArea {
  const itemOf = (botId: string): ResolvedEntry => {
    const resolved = deps.hub.entries.resolve(targetOf(botId))
    const item = resolved.entries.find((candidate) => candidate.entry.connector === connector)
    if (item === undefined) {
      throw new Error(`connector "${connector}" is not available to bot "${botId}"`)
    }
    return item
  }
  return {
    id: `connectors.${connector}`,
    label: name,
    location: placeIn(BOT_SETTINGS_PLACE, CONNECTORS, name),
    entries: async (botId) => {
      const item = itemOf(botId)
      const list: BotSettingEntry[] = [enabledEntry(item, name)]
      for (const field of item.details?.settings ?? []) list.push(fieldEntry(field, item))
      if (item.events !== undefined) {
        list.push(eventsEntry(name, await deps.deliveries.of(botId, item.entry.id)))
      }
      for (const tool of item.details?.tools ?? []) list.push(toolEntry(tool))
      return list
    },
    implied: () => [],
    async apply(botId, changes) {
      try {
        const item = itemOf(botId)
        const plan = planConnectorChanges(connector, item, changes)
        if (overrideChanged(plan)) {
          const target = targetOf(botId)
          const current = deps.hub.entries.override(target, item.entry.id)
          const result = await deps.hub.entries.setOverride(
            target,
            item.entry.id,
            nextOverride(current, plan),
          )
          if (!result.ok) throw new Error(refusalText(result.refusal))
        }
        if (plan.events !== undefined) {
          await deps.deliveries.set(botId, item.entry.id, plan.events)
        }
        return APPLIED
      } catch (error) {
        return refused(error)
      }
    },
  }
}

function namedConnectors(deps: ConnectorAreasDeps): ReadonlyMap<string, ConnectorText> {
  const named = new Map<string, ConnectorText>()
  for (const botId of deps.bots()) {
    for (const item of deps.hub.entries.resolve(targetOf(botId)).entries) {
      const connector = item.entry.connector
      if (connector === undefined || item.name === undefined || named.has(connector)) continue
      named.set(connector, item.name)
    }
  }
  return named
}

export function connectorAreas(deps: ConnectorAreasDeps): SettingsAreaSource {
  return () =>
    [...namedConnectors(deps)].map(([connector, name]) => connectorArea(connector, name, deps))
}
