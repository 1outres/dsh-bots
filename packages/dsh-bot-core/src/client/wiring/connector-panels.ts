import type { ConnectorPanelsFace } from "../connector-panels/face"
import type { ConnectorPanelsHub } from "../connector-panels/model"
import { connectorPanelPlaces } from "../connector-panels/places"
import { openConnectorStream } from "../connector-panels/stream"
import { CONNECTOR_PANEL_WIDTH, createPanelWidth } from "../files/panel-width"
import type { RemoteMount } from "../remote"
import type { ClientContext } from "../types"
import type { ShellPanels } from "./panels"

export interface ConnectorPanelsSources {
  readonly remote: Promise<RemoteMount>
  readonly panels: ConnectorPanelsHub
  readonly surfaces: ShellPanels
}

export function wireConnectorPanels(
  ctx: ClientContext,
  sources: ConnectorPanelsSources,
): ConnectorPanelsFace {
  return {
    panels: sources.panels,
    places: connectorPanelPlaces(sources.surfaces),
    width: createPanelWidth(CONNECTOR_PANEL_WIDTH),
    text: (value) => ctx.locale.resolveText({ ...value }),
    openStream: (botId, entryId, name) => openConnectorStream(sources.remote, botId, entryId, name),
  }
}
