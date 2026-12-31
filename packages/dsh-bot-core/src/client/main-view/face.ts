import type { ConnectorText } from "@loutres/dsh-connectors/contract"
import type { MainPendingResult, MainSendResult } from "../../shared/main-input"
import type { ConnectorPanelsHub } from "../connector-panels/model"
import type { PanelWidth } from "../files/panel-width"
import type { Observable } from "../observable"
import type { ReadingFace } from "../reading/face"
import type { ElementSeats } from "../seats"
import type { MainViewClient } from "./client"
import type { TimelineImages } from "./images"
import type { TimelinesHub } from "./model"
import type { PresentedImages } from "./presented-images"

export interface MainViewFace {
  readonly timelines: TimelinesHub
  readonly images: TimelineImages
  readonly presentedImages: PresentedImages
  readonly seats: ElementSeats
  readonly width: PanelWidth
  readonly connectors: ConnectorPanelsHub
  connectorText(value: ConnectorText): string
  readonly reading: ReadingFace
  readonly seenRequestIds: (botId: string) => Observable<ReadonlySet<string>>
  readonly pending: {
    read(botId: string, itemId: string): Promise<MainPendingResult>
    discard(botId: string, itemId: string): Promise<MainPendingResult>
  }
  decide: MainViewClient["decide"]
  sendText(botId: string, text: string, requestId: string): Promise<MainSendResult>
}
