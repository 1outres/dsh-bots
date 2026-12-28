import type { ConnectorHub } from "@loutres/dsh-connectors/contract"
import type { HeartbeatWaiting } from "../heartbeat/decide"
import { accountNameOf } from "./names"
import type { InboxStore } from "./store"

export interface InboxWaitingDeps {
  readonly hub: Pick<ConnectorHub, "catalog" | "accounts">
  readonly store: Pick<InboxStore, "unreadStreams" | "unread" | "delivery">
}

export function waitingEvents(deps: InboxWaitingDeps, botId: string): HeartbeatWaiting[] {
  const connections = deps.hub.accounts.connections()
  const catalog = deps.hub.catalog()
  const counts = new Map<
    string,
    { connector: { id: string; name: string }; connectionId: string; count: number }
  >()
  for (const stream of deps.store.unreadStreams()) {
    if (stream.botId !== botId) continue
    if (deps.store.delivery(botId, stream.entryId) !== "queue") continue
    const name = catalog.find((item) => item.id === stream.connector)?.name.en
    if (name === undefined) continue
    const count = deps.store
      .unread(botId, stream.entryId)
      .filter((event) => event.connectionId === stream.connectionId).length
    if (count === 0) continue
    const key = `${stream.connector}\u0000${stream.connectionId}`
    const found = counts.get(key)
    if (found === undefined) {
      counts.set(key, {
        connector: { id: stream.connector, name },
        connectionId: stream.connectionId,
        count,
      })
    } else {
      found.count += count
    }
  }
  return [...counts.values()].map(({ connector, connectionId, count }) => ({
    connector,
    account: accountNameOf(connections, connectionId),
    count,
  }))
}
