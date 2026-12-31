import type { ScreenSize } from "../contract"
import type { OutlineSource, ScreenOutline, ScreenSource, StillSource } from "./contract"

interface Known extends Pick<ScreenOutline, "elements" | "omitted"> {
  readonly screen: ScreenSize
}

const sameSize = (one: ScreenSize, other: ScreenSize) =>
  one.width === other.width && one.height === other.height

export function createScreenSource(
  stills: StillSource,
  outlines: OutlineSource,
  now: () => number,
): ScreenSource {
  let known: Known | undefined

  const outlineOf = async (screen: ScreenSize, signal: AbortSignal): Promise<ScreenOutline> => {
    if (known !== undefined && !sameSize(known.screen, screen)) known = undefined
    let problem: string | null = null
    try {
      const reading = await outlines.outline(signal)
      if (reading.state === "read") {
        const { elements, omitted } = reading
        known = { screen, elements, omitted }
        return { elements, omitted, current: true, problem }
      }
      problem = reading.problem
    } catch (error) {
      signal.throwIfAborted()
      problem = error instanceof Error ? error.message : String(error)
    }
    const { elements, omitted } = known ?? { elements: [], omitted: 0 }
    return { elements, omitted, current: false, problem }
  }

  return {
    async look(signal) {
      const capture = await stills.still(signal)
      const takenAt = now()
      if (capture.state === "running" && capture.secure) {
        return { ...capture, takenAt, outline: await outlineOf(capture.screen, signal) }
      }
      known = undefined
      return capture.state === "running" ? { ...capture, takenAt, outline: null } : capture
    },
  }
}
