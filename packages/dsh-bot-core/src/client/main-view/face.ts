import type { MainSendResult } from "../../shared/main-input"
import type { ConnectorsHub } from "../connectors-hub"
import type { PanelWidth } from "../files/panel-width"
import type { MainViewClient } from "./client"
import type { TimelineImages } from "./images"
import type { TimelinesHub } from "./model"
import type { PresentedImages } from "./presented-images"
import type { SessionLogSeats } from "./seats"
import type { UnreadStore } from "./unread"

export interface MainViewFace {
  readonly timelines: TimelinesHub
  readonly images: TimelineImages
  readonly presentedImages: PresentedImages
  readonly seats: SessionLogSeats
  readonly width: PanelWidth
  readonly connectors: ConnectorsHub
  readonly unread: UnreadStore
  decide: MainViewClient["decide"]
  sendText(botId: string, text: string, requestId: string): Promise<MainSendResult>
}
