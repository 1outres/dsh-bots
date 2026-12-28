import type { ConnectorJson, ConnectorText, PanelView } from "@loutres/dsh-connectors/contract"

export interface BotConnectorName {
  readonly id: string
  readonly name: ConnectorText
}

export interface BotConnectorPanelsSnapshot {
  readonly botId: string
  readonly connectors: readonly BotConnectorName[]
  readonly panels: readonly PanelView[]
}

export interface BotConnectorStreamsApi {
  watch(botId: string, signal?: AbortSignal): AsyncIterable<BotConnectorPanelsSnapshot>
  open(
    botId: string,
    entryId: string,
    stream: string,
    signal?: AbortSignal,
  ): AsyncIterable<ConnectorJson>
}
