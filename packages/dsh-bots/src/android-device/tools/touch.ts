import type { AndroidDevice, DeviceInput } from "../contract"
import { screenshotTool, toolName } from "../wording"
import { between, expectation, pointParameters, resolvePoint } from "./arguments"
import { type DeviceTool, type DeviceToolDeps, deviceTool } from "./define"

const MAX_DURATION_MS = 10_000
const SWIPE_MS = 300

export async function sendInput(device: AndroidDevice, input: DeviceInput, signal: AbortSignal) {
  const { foreground, point } = await device.input(input, signal)
  return { data: { foreground, ...(point === undefined ? {} : { point }) } }
}

export function touchTools(deps: DeviceToolDeps): DeviceTool[] {
  const { wording } = deps
  const [tree, find, image] = [
    toolName(wording, "tree"),
    toolName(wording, "find"),
    screenshotTool(wording),
  ]
  return [
    deviceTool(
      {
        name: "tap",
        kind: "operate",
        description: `Tap an element from ${tree} or ${find} (its centre), or x and y in the latest ${image}'s image. duration_ms (1 to 10000) holds the finger down: about 800 is a long press. Answers the app in front afterwards.`,
        parameters: {
          ...pointParameters(wording, "", "the tap"),
          duration_ms: { type: "integer" },
        },
        title: `Tap on ${wording.owned}?`,
        async run(args, run) {
          const { device, frames } = run.attachment
          const point = resolvePoint(
            { x: args.x, y: args.y, element: args.element },
            frames,
            "the tap",
          )
          return sendInput(
            device,
            {
              kind: "tap",
              at: point.at,
              ...(args.duration_ms === undefined
                ? {}
                : {
                    duration_ms: between("duration_ms", args.duration_ms, 1, MAX_DURATION_MS),
                  }),
              ...expectation(point),
            },
            run.signal,
          )
        },
      },
      deps,
    ),
    deviceTool(
      {
        name: "swipe",
        kind: "operate",
        description: `Move a finger from one point to another, to scroll (swipe up to see what is below) or drag. duration_ms 1 to 10000, default ${SWIPE_MS}; slower swipes scroll without a fling.`,
        parameters: {
          ...pointParameters(wording, "from_", "the start"),
          ...pointParameters(wording, "to_", "the end"),
          duration_ms: { type: "integer" },
        },
        title: `Swipe on ${wording.owned}?`,
        async run(args, run) {
          const { device, frames } = run.attachment
          const from = resolvePoint(
            { x: args.from_x, y: args.from_y, element: args.from_element },
            frames,
            "the start",
          )
          const to = resolvePoint(
            { x: args.to_x, y: args.to_y, element: args.to_element },
            frames,
            "the end",
          )
          return sendInput(
            device,
            {
              kind: "swipe",
              from: from.at,
              to: to.at,
              duration_ms: between("duration_ms", args.duration_ms ?? SWIPE_MS, 1, MAX_DURATION_MS),
              ...expectation(from, to),
            },
            run.signal,
          )
        },
      },
      deps,
    ),
  ]
}
