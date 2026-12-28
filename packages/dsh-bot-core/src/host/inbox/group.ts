import type { InboxEvent } from "./domain"
import type { EventGroup } from "./texts"

export function groupInboxEvents(
  events: readonly InboxEvent[],
  connector: { readonly id: string; readonly name: string },
  account: (connectionId: string) => string,
): EventGroup[] {
  const groups = new Map<string, InboxEvent[]>()
  for (const event of events) {
    const list = groups.get(event.connectionId) ?? []
    list.push(event)
    groups.set(event.connectionId, list)
  }
  return [...groups].map(([connectionId, list]) => ({
    connector,
    account: account(connectionId),
    events: list,
  }))
}
