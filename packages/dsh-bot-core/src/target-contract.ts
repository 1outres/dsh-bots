import type { Context } from "@deepseek-ai/cordis"
import type { ConnectorHub } from "@loutres/dsh-connectors/contract"
import semver from "semver"

export const TARGET_CONTRACT_RANGE = "^0.2.0"

export interface TargetContractHub {
  readonly contract: string
}

export function checkTargetContract(hub: TargetContractHub): void {
  if (!semver.satisfies(hub.contract, TARGET_CONTRACT_RANGE)) {
    throw new Error(
      `connector-hub の契約 ${hub.contract} は bot-core が求める ${TARGET_CONTRACT_RANGE} に合いません`,
    )
  }
}

export function connectorHubOf(ctx: Context): ConnectorHub {
  const hub = ctx.get("connectorHub") as ConnectorHub | undefined
  if (hub === undefined) {
    throw new Error('the "connectorHub" service is not available; inject it')
  }
  return hub
}
