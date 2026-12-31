import { checkScreenshot, type ScreenFrame } from "../../vm-agent"
import { toolName } from "../wording"
import { type DeviceTool, type DeviceToolDeps, deviceTool } from "./define"

const SCREENSHOT_LIMITS = { maxBytes: 12 << 20, maxSide: 8192 } as const

export function screenTools(deps: DeviceToolDeps): DeviceTool[] {
  const { wording } = deps
  const [tree, find] = [toolName(wording, "tree"), toolName(wording, "find")]
  return [
    deviceTool(
      {
        name: "screenshot",
        kind: "observe",
        description: `Look at the whole ${wording.screen} screen as an image. Prefer ${tree}/${find} (they name what is on the screen, with ids to tap); take a screenshot when they cannot tell you (pictures, games, a screen that keeps moving). Coordinates for ${toolName(wording, "tap")} and ${toolName(wording, "swipe")} refer to the LATEST screenshot's image. Apps can forbid it, which shows as black.`,
        parameters: {},
        title: `Take a screenshot of ${wording.owned}?`,
        async run(_args, run) {
          const { device, frames } = run.attachment
          if (run.caller === undefined) {
            throw new Error(
              `a screenshot can only be shown to a calling model; use ${tree} instead`,
            )
          }
          const image = checkScreenshot(await device.screenshot(run.signal), SCREENSHOT_LIMITS)
          const admitted = await run.caller.admitImage({
            mediaType: image.mediaType,
            data: image.data,
            name: `${wording.prefix}.png`,
          })
          if (!admitted.ok) {
            throw new Error(
              `the screenshot cannot be shown: ${admitted.reason}. Use ${tree} instead.`,
            )
          }
          const screen = { width: image.width, height: image.height }
          const model = { width: admitted.image.width, height: admitted.image.height }
          const frame: ScreenFrame = { screen, region: { x: 0, y: 0, ...screen }, model }
          frames.remember(frame)
          return {
            text: `Screenshot ${model.width}x${model.height} of the ${screen.width}x${screen.height} screen. Coordinates now refer to this image.`,
            data: { ...model, screen },
            images: [admitted.image],
          }
        },
      },
      deps,
    ),
  ]
}
