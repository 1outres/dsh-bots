import { type FrameMemory, type Size, toScreen } from "../../vm-agent"
import { type DevicePoint, ELEMENT_ID } from "../contract"
import { type DeviceWording, screenshotTool, toolName } from "../wording"

export interface GivenPoint {
  readonly x: number | undefined
  readonly y: number | undefined
  readonly element: string | undefined
}

export interface ResolvedPoint {
  readonly at: DevicePoint
  readonly screen?: Size
}

export function pointParameters<const P extends string>(
  wording: DeviceWording,
  prefix: P,
  what: string,
) {
  const image = screenshotTool(wording)
  return {
    [`${prefix}x`]: {
      type: "integer",
      description: `X of ${what} in the latest ${image}'s image (give with y, or give an element instead).`,
    },
    [`${prefix}y`]: {
      type: "integer",
      description: `Y of ${what} in the latest ${image}'s image.`,
    },
    [`${prefix}element`]: {
      type: "string",
      description: `Element id from ${toolName(wording, "tree")} or ${toolName(wording, "find")} (like 3fa9c1-4:17) whose centre is ${what}, instead of x and y.`,
    },
  } as {
    readonly [K in `${P}x` | `${P}y`]: { readonly type: "integer"; readonly description: string }
  } & { readonly [K in `${P}element`]: { readonly type: "string"; readonly description: string } }
}

export function resolvePoint(given: GivenPoint, frames: FrameMemory, what: string): ResolvedPoint {
  const { x, y, element } = given
  if (element !== undefined) {
    if (x !== undefined || y !== undefined) {
      throw new Error(`give either x and y or an element for ${what}, not both`)
    }
    if (!ELEMENT_ID.test(element))
      throw new Error(`"${element}" is not an element id like 3fa9c1-4:17`)
    return { at: { element } }
  }
  if (x === undefined || y === undefined) {
    throw new Error(`give x and y (of the latest screenshot) or an element for ${what}`)
  }
  const frame = frames.require()
  return { at: toScreen(frame, { x, y }), screen: frame.screen }
}

export function expectation(...points: readonly ResolvedPoint[]): { expect_screen?: Size } {
  const screen = points.find((point) => point.screen !== undefined)?.screen
  return screen === undefined ? {} : { expect_screen: screen }
}

export function between(name: string, value: number, min: number, max: number): number {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be an integer from ${min} to ${max}`)
  }
  return value
}
