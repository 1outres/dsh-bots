import "../src/capabilities-contract"
import {
  type CapabilityKey,
  type ConnectorText,
  connectorTools,
  defineConnector,
} from "@loutres/dsh-connectors/contract"
import { describe, expect, it } from "vitest"
import { vaultFillersOf } from "../src/host/vaults/fillers"
import { connectorHubFixture } from "./support/connector-hub"

describe("connectors that can fill logins", () => {
  const platformConnector = (
    id: string,
    name: ConnectorText,
    requires: readonly CapabilityKey[],
  ) => {
    const { tool: platformTool } = connectorTools<unknown, undefined>()
    return defineConnector({
      id,
      name,
      description: { en: id },
      icon: { kind: "builtin", name: "tool" },
      tools: [
        platformTool({
          name: "fill",
          description: "Fill.",
          parameters: {},
          requires,
          permission: { default: "ask" },
          preview: () => ({ title: "Fill", fields: [] }),
          execute: async () => ({ text: "ok" }),
        }),
      ],
    })
  }

  it("are the catalog's connectors that need the bot's logins", async () => {
    const platform = await connectorHubFixture()
    try {
      platform.hub.registerConnector(
        platformConnector("browser", { en: "Browser", ja: "ブラウザ" }, ["bot.vault"]),
      )
      platform.hub.registerConnector(platformConnector("notes", { en: "Notes" }, []))
      expect(vaultFillersOf(platform.hub)).toEqual([
        { id: "browser", name: { en: "Browser", ja: "ブラウザ" } },
      ])
    } finally {
      await platform.dispose()
    }
  })
})
