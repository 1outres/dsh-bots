import type { ConnectionProviderFailureCode } from "@loutres/dsh-bot-core"
import type { BridgeCalls } from "./api"

export const BRIDGE_KEYCHAIN = "pass-app"

export class BridgeSetupError extends Error {
  override readonly name = "BridgeSetupError"

  constructor(
    message: string,
    readonly code: ConnectionProviderFailureCode,
  ) {
    super(message)
  }
}

type Setup = Pick<
  BridgeCalls,
  | "guiReady"
  | "setAutomaticUpdate"
  | "automaticUpdate"
  | "setAutostart"
  | "autostart"
  | "setTelemetryDisabled"
  | "telemetryDisabled"
  | "currentKeychain"
  | "version"
>

export interface SetupChecks {
  readonly version: string
  insecureVault(): Promise<boolean>
}

export async function configureBridge(bridge: Setup, checks: SetupChecks): Promise<void> {
  const version = await bridge.version()
  if (version !== checks.version) {
    throw new BridgeSetupError(
      `Proton Mail Bridge says it is version ${version}, not the pinned ${checks.version}`,
      "bridge-version",
    )
  }
  if (await checks.insecureVault()) {
    throw new BridgeSetupError(
      "Proton Mail Bridge keeps a vault without encryption (config/protonmail/bridge-v3/insecure)",
      "bridge-setup",
    )
  }
  await bridge.guiReady()
  await bridge.setAutomaticUpdate(false)
  await bridge.setAutostart(false)
  await bridge.setTelemetryDisabled(true)
  if ((await bridge.automaticUpdate()) !== false) {
    throw new BridgeSetupError(
      "Proton Mail Bridge did not turn off automatic updates",
      "bridge-setup",
    )
  }
  if ((await bridge.autostart()) !== false) {
    throw new BridgeSetupError(
      "Proton Mail Bridge did not turn off starting with the desktop",
      "bridge-setup",
    )
  }
  if ((await bridge.telemetryDisabled()) !== true) {
    throw new BridgeSetupError("Proton Mail Bridge did not turn off telemetry", "bridge-setup")
  }
  const keychain = await bridge.currentKeychain()
  if (keychain !== BRIDGE_KEYCHAIN) {
    throw new BridgeSetupError(
      `Proton Mail Bridge uses the keychain ${keychain}, not its own pass store (${BRIDGE_KEYCHAIN})`,
      "bridge-setup",
    )
  }
}
