import type { AndroidDevice } from "./contract"
import { type DeviceWording, toolName } from "./wording"

export async function ensureRunning(
  device: Pick<AndroidDevice, "start">,
  boot: AbortSignal,
  signal: AbortSignal,
  wording: DeviceWording,
): Promise<{ readonly started: boolean }> {
  let started = false
  for (;;) {
    const progress = await device.start(signal)
    started ||= progress.started
    if (progress.state === "running") return { started }
    if (boot.aborted) {
      throw new Error(
        `${wording.name} is still starting and took too long, so this call did nothing. ${toolName(wording, "status")} says when it runs.`,
      )
    }
  }
}
