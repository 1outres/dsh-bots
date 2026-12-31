import {
  apkPath,
  type DeviceTool,
  type DeviceToolDeps,
  deviceTool,
  deviceTools,
} from "../../../android-device"
import { ANDROID_WORDING } from "../wording"

export function androidTools(
  given: Omit<DeviceToolDeps, "wording" | "installApk">,
): readonly DeviceTool[] {
  const deps: DeviceToolDeps = {
    ...given,
    wording: ANDROID_WORDING,
    installApk(run, path) {
      const { workspace } = run.capability("bot.environment")
      return run.attachment.device.install(apkPath(workspace, path), run.signal)
    },
  }
  return [statusTool(deps), ...deviceTools(deps)]
}

function statusTool(deps: DeviceToolDeps): DeviceTool {
  return deviceTool(
    {
      name: "status",
      kind: "observe",
      description:
        "Whether the bot's Android runs (stopped, booting or running), its version, screen size and the app in front. Does not start it: the other android tools do that when they need it, which can take minutes.",
      parameters: {},
      stopped: true,
      title: "Read the state of the bot's Android?",
      async run(_args, run) {
        return { data: { ...(await run.attachment.device.status(run.signal)) } }
      },
    },
    deps,
  )
}
