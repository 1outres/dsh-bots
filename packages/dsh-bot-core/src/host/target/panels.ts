import type { ConnectorHub, ConnectorJson, Disposer } from "@loutres/dsh-connectors/contract"
import type { BotConnectorName, BotConnectorPanelsSnapshot } from "../../shared/panels"
import type { RemoteCaller } from "../approvals/approvals"

export interface BotConnectorPanelsDeps {
  readonly hub: Pick<ConnectorHub, "entries" | "panels">
  exists(botId: string): boolean
}

export interface PanelStreamRequest {
  readonly caller: RemoteCaller | undefined
  readonly botId: string
  readonly entryId: string
  readonly stream: string
  readonly uplink: AsyncIterable<ConnectorJson>
  readonly signal: AbortSignal
}

export interface BotConnectorPanels {
  snapshot(botId: string): BotConnectorPanelsSnapshot
  subscribe(botId: string, listener: () => void): Disposer
  open(request: PanelStreamRequest): AsyncIterable<ConnectorJson>
}

const targetOf = (botId: string) => ({ kind: "bot", id: botId }) as const

export function createBotConnectorPanels(deps: BotConnectorPanelsDeps): BotConnectorPanels {
  const existing = (botId: string) => {
    if (!deps.exists(botId)) throw new Error(`bot "${botId}" does not exist`)
    return targetOf(botId)
  }
  const namesOf = (botId: string): BotConnectorName[] =>
    deps.hub.entries.resolve(targetOf(botId)).entries.flatMap((item) => {
      const id = item.entry.connector
      return id === undefined || item.name === undefined ? [] : [{ id, name: item.name }]
    })
  return {
    snapshot(botId) {
      const target = existing(botId)
      return { botId, connectors: namesOf(botId), panels: deps.hub.panels.list(target) }
    },
    subscribe(botId, listener) {
      const offs = [
        deps.hub.panels.subscribe((target) => {
          if (target.kind === "bot" && target.id === botId) listener()
        }),
        deps.hub.entries.subscribe(listener),
      ]
      return () => {
        for (const off of offs) off()
      }
    },
    async *open(request) {
      if (request.caller?.kind !== "owner") {
        throw new Error("only the owner of the DSH Host may open a connector's stream")
      }
      const target = existing(request.botId)
      yield* deps.hub.panels.open({
        target,
        entryId: request.entryId,
        stream: request.stream,
        uplink: request.uplink,
        signal: request.signal,
      })
    },
  }
}
