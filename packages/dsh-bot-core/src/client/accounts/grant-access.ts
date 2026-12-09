import type { BotConnectionsSnapshot, ConnectionProviderView } from "../../shared/connections"
import type { BotConnectorAccount } from "../../shared/connectors"
import type { ConnectorShown } from "../connector-shown"
import type { OAuthSignInRequest } from "./sign-in"

export interface GrantAccess {
  readonly provider: ConnectionProviderView
  readonly accounts: readonly BotConnectorAccount[]
}

export function grantAccessOf(
  view: ConnectorShown,
  snapshot: BotConnectionsSnapshot,
): GrantAccess | undefined {
  const { connector } = view
  if (connector.connections?.kind !== "oauth") return undefined
  const providerId = connector.connections.provider
  const provider = snapshot.providers.find((item) => item.id === providerId)
  if (provider === undefined || provider.method.kind !== "oauth") return undefined
  if (!provider.services.some((service) => service.connectorId === connector.id)) return undefined
  const accounts = (view.accounts ?? []).filter(
    (account) => account.method === "oauth" && account.status === "active" && !account.granted,
  )
  return accounts.length === 0 ? undefined : { provider, accounts }
}

export const grantAccessRequestOf = (
  connectorId: string,
  account: BotConnectorAccount,
): OAuthSignInRequest => ({ services: [connectorId], connectionId: account.connectionId })
