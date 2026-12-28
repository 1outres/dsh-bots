import type { VaultKit } from "@loutres/dsh-bot-core"
import type { ConnectorDefinition, ConnectorIcon } from "@loutres/dsh-connectors/contract"
import type { McpClientDeps } from "@loutres/dsh-connectors/mcp"
import { BROWSER_CONNECTOR_ID, DESKTOP_CONNECTOR_ID } from "../shared/connector"
import { type GeneratedServer, offeredTools } from "./catalog"
import { BrowserConnections } from "./connections"
import { keysTools } from "./keys/tools"
import { type BrowserInstallation, createBrowserPreparation } from "./preparation"
import { type BrowserAttachment, browserAttachment } from "./session"
import { type DesktopOperated, withDesktopControl } from "./tool"
import { browserTools } from "./tools"
import { vaultTools } from "./vault/tools"

export interface BrowserConnectorDeps extends McpClientDeps {
  readonly generated: GeneratedServer
  readonly installation: BrowserInstallation
  readonly kit: VaultKit
  readonly icon: ConnectorIcon
  readonly desktop: DesktopOperated
  mark(): string
}

export function createBrowserConnector(
  deps: BrowserConnectorDeps,
): ConnectorDefinition<unknown, BrowserAttachment> {
  const connections = new BrowserConnections()
  return {
    id: BROWSER_CONNECTOR_ID,
    name: { en: "Browser", ja: "ブラウザ" },
    description: {
      en: "The Google Chrome on the bot's desktop, which the bot drives with Playwright MCP in its VM (page snapshots, forms, screenshots). Needs the desktop.",
      ja: "ボットのデスクトップの Google Chrome。ボットは VM の中の Playwright MCP で操作します（ページのスナップショット、フォーム、スクリーンショット）。デスクトップが必要です。",
    },
    icon: deps.icon,
    requires: {
      capabilities: ["bot.environment", "bot.vault"],
      targetKinds: ["bot"],
      connectors: [DESKTOP_CONNECTOR_ID],
    },
    sessions: { bot: "bot" },
    preparation: {
      ...createBrowserPreparation(deps),
      hint: {
        en: "The browser is prepared after the desktop; the first time can take a minute.",
        ja: "ブラウザはデスクトップのあとに準備されます。初回は 1 分ほどかかることがあります。",
      },
    },
    attachment: browserAttachment({ ...deps, connections }),
    tools: [
      ...browserTools(offeredTools(deps.generated.tools), connections),
      ...keysTools({ ...deps, connections }),
      ...vaultTools({ ...deps, connections }),
    ].map((tool) => withDesktopControl(tool, deps.desktop)),
  }
}
