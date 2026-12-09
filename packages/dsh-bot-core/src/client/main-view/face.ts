import type { ConnectorsHub } from "../connectors-hub"
import type { PanelWidth } from "../files/panel-width"
import type { MainViewClient } from "./client"
import type { TimelineImages } from "./images"
import type { TimelinesHub } from "./model"
import type { PresentedImages } from "./presented-images"
import type { SessionLogSeats } from "./seats"

export interface MainViewFace {
  readonly timelines: TimelinesHub
  readonly images: TimelineImages
  readonly presentedImages: PresentedImages
  readonly seats: SessionLogSeats
  readonly width: PanelWidth
  readonly connectors: ConnectorsHub
  decide: MainViewClient["decide"]
}
