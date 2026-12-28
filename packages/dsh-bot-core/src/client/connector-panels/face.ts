import type { ConnectorText } from "@loutres/dsh-connectors/contract"
import type { ConnectorPanelStream } from "../../connector-panel-contract"
import type { PanelWidth } from "../files/panel-width"
import type { ConnectorPanelsHub } from "./model"
import type { ConnectorPanelPlaces } from "./places"

export type OpenConnectorStream = (
  botId: string,
  entryId: string,
  name: string,
) => ConnectorPanelStream

export interface ConnectorPanelsFace {
  readonly panels: ConnectorPanelsHub
  readonly places: ConnectorPanelPlaces
  readonly width: PanelWidth
  text(value: ConnectorText): string
  readonly openStream: OpenConnectorStream
}
