import type { FrameMemory } from "../vm-agent"
import type { AndroidDevice } from "./contract"

export interface DeviceSession {
  readonly device: AndroidDevice
  readonly frames: FrameMemory
}
