import type { BotConnectorConnections } from "../../connector-contract"
import type { ConnectionServiceView } from "../../shared/connections"
import type { ConnectorCatalog } from "../connectors/catalog"
import type { ConnectionProviders } from "./providers"

export interface ConnectionServices {
  of(provider: string): readonly ConnectionServiceView[]
}

function scopesOf(connections: BotConnectorConnections): readonly string[] {
  switch (connections.kind) {
    case "oauth":
      return [...connections.scopes]
    case "managed":
    case "credential":
    case "secret":
      return []
  }
}

export function createConnectionServices(
  catalog: Pick<ConnectorCatalog, "list">,
  providers: Pick<ConnectionProviders, "get">,
): ConnectionServices {
  return {
    of(provider) {
      const entry = providers.get(provider)
      if (entry === undefined) return []
      const found = new Map<string, ConnectionServiceView>()
      for (const connector of catalog.list()) {
        const { connections } = connector
        if (connections?.provider !== provider || connections.kind !== entry.kind) continue
        found.set(connector.id, {
          connectorId: connector.id,
          name: connector.name,
          scopes: scopesOf(connections),
        })
      }
      for (const connectorId of entry.services ?? []) {
        if (found.has(connectorId)) continue
        found.set(connectorId, { connectorId, name: connectorId, scopes: [] })
      }
      return [...found.values()]
    },
  }
}
