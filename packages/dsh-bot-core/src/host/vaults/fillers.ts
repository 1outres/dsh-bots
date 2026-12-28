import type { ConnectorHub } from "@loutres/dsh-connectors/contract"
import type { VaultFillerView } from "../../shared/vaults"

export const VAULT_CAPABILITY = "bot.vault"

export function vaultFillersOf(hub: Pick<ConnectorHub, "catalog">): readonly VaultFillerView[] {
  return hub
    .catalog()
    .filter((item) => item.capabilities.includes(VAULT_CAPABILITY))
    .map((item) => ({ id: item.id, name: item.name }))
}
