import type { ConnectorHub, ConnectorText, EntryRefusal } from "@loutres/dsh-connectors/contract"
import type { BotCreationOptionOffer } from "../../shared/bots"
import { type BotCreateInput, validateCreationChoices } from "../../shared/bots"
import type { BotEnvironmentNeed } from "../../shared/environment"
import { type ConnectorMinimums, connectorMinimumNeeds } from "./admission"

export const WORKSTATION_CONNECTORS = ["desktop", "browser"] as const

export interface CreationWiringDeps {
  readonly hub: Pick<ConnectorHub, "catalog" | "entries">
  readonly minimums: Pick<ConnectorMinimums, "list">
}

export interface CreationConnectors {
  offer(): readonly BotCreationOptionOffer[]
  needs(input: unknown): readonly BotEnvironmentNeed[]
  created(botId: string, input: BotCreateInput): Promise<void>
}

const refusalText = (refusal: EntryRefusal): string => {
  switch (refusal.kind) {
    case "source-missing":
      return `the connector source "${refusal.source}" is not registered`
    case "invalid-input":
      return refusal.problem.en
    case "invalid-values":
      return refusal.problem.en
    case "scope":
      return refusal.reason.en
    case "duplicate":
      return `"${refusal.connector}" is already added for this bot`
    case "not-found":
      return `the entry "${refusal.entry}" is not found`
  }
}

const textOf = (text: ConnectorText): string => text.en

export function createCreationWiring(deps: CreationWiringDeps): CreationConnectors {
  const platformConnectors = () => {
    const catalog = deps.hub.catalog()
    const found = WORKSTATION_CONNECTORS.map((id) => catalog.find((item) => item.id === id))
    return found.every((item) => item !== undefined)
      ? (found as readonly { readonly id: string; readonly name: ConnectorText }[])
      : []
  }
  const needs = () => {
    const connectors = platformConnectors()
    if (connectors.length === 0) return []
    const names = new Map(connectors.map((item) => [item.id, textOf(item.name)]))
    return connectorMinimumNeeds(
      deps.minimums.list(),
      (connectorId) => names.has(connectorId),
      (connectorId) => names.get(connectorId) ?? connectorId,
    )
  }
  const selected = (input: unknown) =>
    platformConnectors().length > 0 && validateCreationChoices(input).workstation
  return {
    offer: () =>
      platformConnectors().length === 0 ? [] : [{ option: "workstation" as const, needs: needs() }],
    needs: (input) => (selected(input) ? needs() : []),
    async created(botId, input) {
      if (!selected(input)) return
      for (const connector of WORKSTATION_CONNECTORS) {
        const result = await deps.hub.entries.add({
          source: { id: "catalog", input: { connector } },
          scope: { kind: "target", target: { kind: "bot", id: botId } },
          base: { accounts: [], settings: {}, permissions: {} },
        })
        if (!result.ok) {
          throw new Error(
            `the ${connector} connector could not be added to bot "${botId}": ${refusalText(result.refusal)}`,
          )
        }
      }
    },
  }
}
