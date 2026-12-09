import type { MessageKey } from "../i18n"
import type { Translate } from "../types"
import { type DurationUnit, durationParts } from "./run-duration"

const UNIT_KEYS = {
  hour: "mainView.duration.hour",
  minute: "mainView.duration.minute",
  second: "mainView.duration.second",
} as const satisfies Record<DurationUnit, MessageKey>

export function durationText(t: Translate, ms: number): string {
  return durationParts(ms)
    .map((part) => t(UNIT_KEYS[part.unit], { count: part.value }))
    .join(" ")
}
