import type { FrameMemory } from "../vm-agent"
import type { AndroidDevice } from "./contract"
import type { ScreenFeed } from "./screen/contract"
import type { PersonDevice } from "./screen/person"

export interface DeviceSession {
  readonly device: AndroidDevice
  readonly frames: FrameMemory
  readonly screen: ScreenFeed
  readonly person: PersonDevice
}
