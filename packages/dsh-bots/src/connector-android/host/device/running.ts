import type { AndroidDevice } from "./contract"

export async function ensureRunning(
  device: Pick<AndroidDevice, "start">,
  boot: AbortSignal,
  signal: AbortSignal,
): Promise<{ readonly started: boolean }> {
  let started = false
  for (;;) {
    const progress = await device.start(signal)
    started ||= progress.started
    if (progress.state === "running") return { started }
    if (boot.aborted) {
      throw new Error(
        "Android is still starting and took too long, so this call did nothing. android_status says when it runs.",
      )
    }
  }
}
