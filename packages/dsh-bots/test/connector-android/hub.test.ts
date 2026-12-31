import { expect, it } from "vitest"
import { connectorHubFixture } from "../../../dsh-bot-core/test/support/connector-hub"
import { createAndroidConnector } from "../../src/connector-android/host/connector"
import { readAndroidIcon, readAndroidSources } from "../../src/connector-android/index"
import { androidControl, VAULT_KIT } from "./support"

it("registers with the real connector hub", async () => {
  const connector = createAndroidConnector({
    sources: await readAndroidSources(),
    icon: await readAndroidIcon(),
    deadline: (ms) => AbortSignal.timeout(ms),
    vaultKit: VAULT_KIT,
    clock: { now: () => 0, later: () => () => {} },
    control: androidControl(),
  })
  const { hub, dispose } = await connectorHubFixture()
  try {
    expect(() => hub.registerConnector(connector)).not.toThrow()
  } finally {
    await dispose()
  }
})
