import type { PicturePoint, PictureSize, ScreenUp } from "../screen/contract"

export interface Touch {
  readonly x: number
  readonly y: number
  readonly at: number
}

export type Gesture = Extract<ScreenUp, { type: "tap" | "swipe" }>

const STILL_PX = 8
const HOLD_MS = 500
const MAX_HOLD_MS = 10_000
const SWIPE_MS = { min: 80, max: 3_000 } as const

const within = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

export function gestureOf(
  down: Touch,
  up: Touch,
  box: { readonly width: number; readonly height: number },
  picture: PictureSize,
): Gesture {
  const inPicture = ({ x, y }: Touch): PicturePoint => ({
    x: within(Math.floor((x * picture.width) / box.width), 0, picture.width - 1),
    y: within(Math.floor((y * picture.height) / box.height), 0, picture.height - 1),
  })
  const took = Math.round(up.at - down.at)
  if (Math.hypot(up.x - down.x, up.y - down.y) < STILL_PX) {
    const durationMs = took < HOLD_MS ? null : Math.min(took, MAX_HOLD_MS)
    return { type: "tap", ...inPicture(down), durationMs, picture }
  }
  return {
    type: "swipe",
    from: inPicture(down),
    to: inPicture(up),
    durationMs: within(took, SWIPE_MS.min, SWIPE_MS.max),
    picture,
  }
}
