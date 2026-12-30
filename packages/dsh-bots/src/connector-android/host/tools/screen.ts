import { checkScreenshot, type ScreenFrame } from "../../../vm-agent"
import { type AndroidToolDefinition, type AndroidToolDeps, androidTool } from "./define"

const SCREENSHOT_LIMITS = { maxBytes: 12 << 20, maxSide: 8192 } as const

export function screenTools(deps: AndroidToolDeps): AndroidToolDefinition[] {
  return [
    androidTool(
      {
        name: "status",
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
    ),
    androidTool(
      {
        name: "screenshot",
        description:
          "Look at the whole Android screen as an image. Prefer android_tree/android_find (they name what is on the screen, with ids to tap); take a screenshot when they cannot tell you (pictures, games, a screen that keeps moving). Coordinates for android_tap and android_swipe refer to the LATEST screenshot's image. Apps can forbid it, which shows as black.",
        parameters: {},
        title: "Take a screenshot of the bot's Android?",
        async run(_args, run) {
          const { device, frames } = run.attachment
          if (run.caller === undefined) {
            throw new Error(
              "a screenshot can only be shown to a calling model; use android_tree instead",
            )
          }
          const image = checkScreenshot(await device.screenshot(run.signal), SCREENSHOT_LIMITS)
          const admitted = await run.caller.admitImage({
            mediaType: image.mediaType,
            data: image.data,
            name: "android.png",
          })
          if (!admitted.ok) {
            throw new Error(
              `the screenshot cannot be shown: ${admitted.reason}. Use android_tree instead.`,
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
