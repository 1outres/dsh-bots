import { INPUT_NOTES, type InputNote, KEYS, type ScreenSize } from "../contract"
import {
  BLOCKED_REASONS,
  type PicturePoint,
  type PictureSize,
  SCREEN_HOLDERS,
  type ScreenDown,
  type ScreenRequest,
  type ScreenUp,
} from "./contract"
import { textProblem } from "./text"

export const SCREEN_STREAM = "screen"

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/

type Item = Readonly<Record<string, unknown>>

const itemOf = (value: unknown): Item =>
  typeof value === "object" && value !== null ? (value as Item) : {}
const isTime = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0
const isSide = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0 && value <= 16_384

const isId = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0

function unknown(): never {
  throw new Error("unknown screen item from the Host")
}

function parseStill(item: Item): ScreenDown {
  const { mediaType, data, width, height, takenAt } = item
  const screen = itemOf(item.screen)
  if (
    mediaType !== "image/jpeg" ||
    typeof data !== "string" ||
    !BASE64.test(data) ||
    !isSide(width) ||
    !isSide(height) ||
    !isSide(screen.width) ||
    !isSide(screen.height) ||
    !isTime(takenAt)
  ) {
    return unknown()
  }
  const size = { width: screen.width, height: screen.height }
  return { type: "still", mediaType, data, width, height, screen: size, takenAt }
}

function parseAbsent({ state, reason, detail }: Item): ScreenDown {
  if (state === "stopped" || state === "booting") return { type: "absent", state }
  const known = BLOCKED_REASONS.find((candidate) => candidate === reason)
  if (state !== "blocked" || known === undefined) return unknown()
  if (detail !== null && typeof detail !== "string") return unknown()
  return { type: "absent", state, reason: known, detail }
}

function parseRequest(value: unknown): ScreenRequest | null {
  if (value === null) return null
  const { id, reason, since } = itemOf(value)
  if (typeof id !== "string" || typeof reason !== "string" || !isTime(since)) return unknown()
  return { id, reason, since }
}

function parseControl(item: Item): ScreenDown {
  const holder = SCREEN_HOLDERS.find((candidate) => candidate === item.holder)
  if (holder === undefined) return unknown()
  return { type: "control", holder, request: parseRequest(item.request) }
}

const isNote = (value: unknown): value is InputNote => INPUT_NOTES.some((note) => note === value)

function parseTyped({ id, notes }: Item): ScreenDown {
  if (!isId(id) || !Array.isArray(notes) || !notes.every(isNote)) return unknown()
  return { type: "typed", id, notes }
}

function parseNotTyped({ id, code, message }: Item): ScreenDown {
  if (!isId(id) || typeof code !== "string" || typeof message !== "string") return unknown()
  return { type: "not-typed", id, code, message }
}

export function parseScreenDown(value: unknown): ScreenDown {
  const item = itemOf(value)
  switch (item.type) {
    case "still":
      return parseStill(item)
    case "same":
      return isTime(item.takenAt) ? { type: "same", takenAt: item.takenAt } : unknown()
    case "absent":
      return parseAbsent(item)
    case "trouble":
      return typeof item.message === "string" && isTime(item.retryInMs)
        ? { type: "trouble", message: item.message, retryInMs: item.retryInMs }
        : unknown()
    case "control":
      return parseControl(item)
    case "refused":
      return typeof item.code === "string" && typeof item.message === "string"
        ? { type: "refused", code: item.code, message: item.message }
        : unknown()
    case "typed":
      return parseTyped(item)
    case "not-typed":
      return parseNotTyped(item)
    default:
      return unknown()
  }
}

const MAX_PRESS_MS = 10_000

function malformed(): never {
  throw new Error("unknown screen item from the browser")
}

const only = (item: Item, ...keys: readonly string[]) => {
  if (Object.keys(item).some((key) => key !== "type" && !keys.includes(key))) malformed()
}

function sizeFrom(value: unknown): ScreenSize {
  const { width, height } = itemOf(value)
  return isSide(width) && isSide(height) ? { width, height } : malformed()
}

const pictureFrom = (value: unknown): PictureSize => ({
  ...sizeFrom(value),
  screen: sizeFrom(itemOf(value).screen),
})

function pointFrom(value: Item, { width, height }: PictureSize): PicturePoint {
  const { x, y } = value
  return isId(x) && isId(y) && x < width && y < height ? { x, y } : malformed()
}

const pressFrom = (value: unknown): number =>
  isId(value) && value >= 1 && value <= MAX_PRESS_MS ? value : malformed()

function parseGesture(item: Item): ScreenUp {
  const picture = pictureFrom(item.picture)
  if (item.type === "tap") {
    only(item, "x", "y", "durationMs", "picture")
    const durationMs = item.durationMs === null ? null : pressFrom(item.durationMs)
    return { type: "tap", ...pointFrom(item, picture), durationMs, picture }
  }
  only(item, "from", "to", "durationMs", "picture")
  return {
    type: "swipe",
    from: pointFrom(itemOf(item.from), picture),
    to: pointFrom(itemOf(item.to), picture),
    durationMs: pressFrom(item.durationMs),
    picture,
  }
}

export function parseScreenUp(value: unknown): ScreenUp {
  const item = itemOf(value)
  switch (item.type) {
    case "take":
    case "release":
    case "decline":
    case "start":
      only(item)
      return { type: item.type }
    case "tap":
    case "swipe":
      return parseGesture(item)
    case "key": {
      only(item, "key")
      const key = KEYS.find((candidate) => candidate === item.key)
      return key === undefined ? malformed() : { type: "key", key }
    }
    case "text":
      only(item, "id", "value")
      if (!isId(item.id) || typeof item.value !== "string") return malformed()
      return textProblem(item.value) === null
        ? { type: "text", id: item.id, value: item.value }
        : malformed()
    case "cancelText":
      only(item, "id")
      return isId(item.id) ? { type: "cancelText", id: item.id } : malformed()
    default:
      return malformed()
  }
}
