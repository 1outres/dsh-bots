import { BLOCKED_REASONS, type ScreenDown } from "./contract"

export const SCREEN_STREAM = "screen"

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/

type Item = Readonly<Record<string, unknown>>

const itemOf = (value: unknown): Item =>
  typeof value === "object" && value !== null ? (value as Item) : {}
const isTime = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0
const isSide = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0 && value <= 16_384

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
    default:
      return unknown()
  }
}
