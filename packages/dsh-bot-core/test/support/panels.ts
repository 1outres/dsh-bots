import type { PanelView } from "@loutres/dsh-connectors/contract"
import type { ConnectorPanelsState } from "../../src/client/connector-panels/model"
import type { BotConnectorName } from "../../src/shared/panels"

export const desktopPanel = (over: Partial<PanelView> = {}): PanelView => ({
  entryId: "entry-desktop",
  connector: "desktop",
  title: { en: "Desktop" },
  icon: { kind: "builtin", name: "desktop" },
  presentation: "popover",
  streams: ["screen"],
  status: { text: { en: "Idle" }, tone: "neutral" },
  ...over,
})

export const readyPanels = (
  panels: readonly PanelView[],
  connectors: readonly BotConnectorName[] = [],
): ConnectorPanelsState => ({
  status: "ready",
  snapshot: { botId: "x", connectors, panels },
  reconnecting: false,
})
