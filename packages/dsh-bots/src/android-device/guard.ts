import { type HumanControl, userInControl } from "../handoff"
import type { FrameMemory } from "../vm-agent"
import type { AndroidDevice } from "./contract"
import type { DeviceWording } from "./wording"

export function requireBotInControl(
  control: HumanControl,
  botId: string,
  wording: DeviceWording,
): void {
  if (control.view(botId).controller === "human") throw userInControl(wording.owned)
}

export function guardedDevice(device: AndroidDevice, allowed: () => void): AndroidDevice {
  return {
    ...device,
    async input(input, signal) {
      allowed()
      return device.input(input, signal)
    },
    async launch(packageName, signal) {
      allowed()
      return device.launch(packageName, signal)
    },
    async install(path, signal) {
      allowed()
      return device.install(path, signal)
    },
    async clipboardSet(text, signal) {
      allowed()
      return device.clipboardSet(text, signal)
    },
  }
}

export function forgetOnReturn(
  frames: FrameMemory,
  control: HumanControl,
  botId: string,
): () => void {
  return control.subscribe((changed, change) => {
    if (changed === botId && change.kind === "returned") frames.forget()
  })
}
