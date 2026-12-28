import type {
  ConnectionAccounts,
  ConnectionView,
  ConnectorEntries,
  ConnectorReadinessView,
} from "@loutres/dsh-connectors/contract"
import type { BotStatusConnector } from "../../internal"

export interface ConnectorStatusSources {
  readonly entries: Pick<ConnectorEntries, "resolve">
  readonly readiness: Pick<ConnectorReadinessView, "readiness">
  readonly accounts: Pick<ConnectionAccounts, "connections">
}

function accountName(connection: ConnectionView): string {
  return connection.account.email ?? connection.label
}

export function connectorStatusOf(
  sources: ConnectorStatusSources,
  botId: string,
): readonly BotStatusConnector[] {
  const target = { kind: "bot", id: botId } as const
  const connections = new Map(sources.accounts.connections().map((view) => [view.id, view]))
  return sources.entries.resolve(target).entries.flatMap((item): BotStatusConnector[] => {
    if (!item.switch.on || item.name === undefined) return []
    const accounts = item.values.accounts.flatMap((id) => {
      const connection = connections.get(id)
      return connection?.status === "active" ? [accountName(connection)] : []
    })
    return [
      {
        name: item.name.en,
        readiness: sources.readiness.readiness(target, item.entry.id),
        accounts,
      },
    ]
  })
}
