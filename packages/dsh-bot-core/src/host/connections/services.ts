import type { ConnectionServiceView } from "../../shared/connections"
import type { ConnectorCatalog } from "../connectors/catalog"
import type { ConnectionProviders } from "./providers"

export interface ConnectionServices {
  of(provider: string): readonly ConnectionServiceView[]
}

export function createConnectionServices(
  catalog: Pick<ConnectorCatalog, "list">,
  providers: Pick<ConnectionProviders, "get">,
): ConnectionServices {
  return {
    of(provider) {
      const kind = providers.get(provider)?.kind
      return catalog.list().flatMap((connector) => {
        const { connections } = connector
        if (connections?.provider !== provider || connections.kind !== kind) return []
        return [
          {
            connectorId: connector.id,
            name: connector.name,
            scopes: connections.kind === "oauth" ? [...connections.scopes] : [],
          },
        ]
      })
    },
  }
}
