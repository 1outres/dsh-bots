import type { ConnectionProviderView } from "../../shared/connections"

export interface AddAccountRequest {
  readonly services: readonly string[]
  readonly label?: string
}

export const initialGrants = (provider: ConnectionProviderView): readonly string[] =>
  provider.services.map((service) => service.connectorId)

export function addAccountBlocked(
  provider: ConnectionProviderView,
  services: readonly string[],
  label: string,
): boolean {
  return services.length === 0 || (provider.identity === "named" && label.trim() === "")
}

export function signInRequestOf(services: readonly string[], label: string): AddAccountRequest {
  const name = label.trim()
  return name === "" ? { services } : { services, label: name }
}
