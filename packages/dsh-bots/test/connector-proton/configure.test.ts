import { describe, expect, it } from "vitest"
import type { BridgeCalls } from "../../src/connector-proton/host/bridge/api"
import { configureBridge } from "../../src/connector-proton/host/bridge/configure"

function calls(overrides: Partial<Record<string, unknown>> = {}) {
  const log: string[] = []
  const state = {
    update: true,
    autostart: true,
    telemetryOff: false,
    keychain: "pass-app",
    ...overrides,
  }
  const bridge = {
    guiReady: async () => void log.push("guiReady"),
    setAutomaticUpdate: async (on: boolean) => {
      log.push(`setAutomaticUpdate ${on}`)
      if (overrides.keepUpdate !== true) state.update = on
    },
    automaticUpdate: async () => state.update,
    setAutostart: async (on: boolean) => {
      log.push(`setAutostart ${on}`)
      state.autostart = on
    },
    autostart: async () => state.autostart,
    setTelemetryDisabled: async (off: boolean) => {
      log.push(`setTelemetryDisabled ${off}`)
      state.telemetryOff = off
    },
    telemetryDisabled: async () => state.telemetryOff,
    currentKeychain: async () => state.keychain,
    version: async () => overrides.version ?? "3.27.2",
  } as unknown as BridgeCalls
  return { bridge, log }
}

const CHECKS = { version: "3.27.2", insecureVault: async () => false }

describe("setting Bridge up", () => {
  it("refuses a Bridge that names another version than the pinned one", async () => {
    const { bridge } = calls({ version: "3.30.0" })
    await expect(configureBridge(bridge, CHECKS)).rejects.toThrow(
      "Proton Mail Bridge says it is version 3.30.0, not the pinned 3.27.2",
    )
  })

  it("refuses a Bridge that keeps an unencrypted vault", async () => {
    const { bridge } = calls()
    await expect(
      configureBridge(bridge, { version: "3.27.2", insecureVault: async () => true }),
    ).rejects.toThrow(
      "Proton Mail Bridge keeps a vault without encryption (config/protonmail/bridge-v3/insecure)",
    )
  })

  it("calls GuiReady, turns off updates, autostart and telemetry, and reads them back", async () => {
    const { bridge, log } = calls()
    await configureBridge(bridge, CHECKS)
    expect(log).toEqual([
      "guiReady",
      "setAutomaticUpdate false",
      "setAutostart false",
      "setTelemetryDisabled true",
    ])
  })

  it("refuses a Bridge that does not keep a setting", async () => {
    const { bridge } = calls({ keepUpdate: true })
    await expect(configureBridge(bridge, CHECKS)).rejects.toThrow(
      "Proton Mail Bridge did not turn off automatic updates",
    )
  })

  it("refuses a Bridge that does not use its own pass store", async () => {
    const { bridge } = calls({ keychain: "secret-service" })
    await expect(configureBridge(bridge, CHECKS)).rejects.toThrow(
      "Proton Mail Bridge uses the keychain secret-service, not its own pass store (pass-app)",
    )
  })
})
