import type { FrameMemory } from "../vm-agent"
import type { AndroidDevice } from "./contract"
import type { ScreenFeed } from "./screen/contract"

export interface DeviceSession {
  readonly device: AndroidDevice
  readonly frames: FrameMemory
  readonly screen: ScreenFeed
}
