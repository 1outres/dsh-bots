export type ConnectorEventDelivery = "off" | "notify" | "queue"

export const CONNECTOR_EVENT_DELIVERIES: readonly ConnectorEventDelivery[] = [
  "off",
  "notify",
  "queue",
]

export interface BotInboxApi {
  delivery(botId: string, entryId: string): Promise<ConnectorEventDelivery | undefined>
  setDelivery(
    botId: string,
    entryId: string,
    delivery: ConnectorEventDelivery,
  ): Promise<ConnectorEventDelivery>
}
