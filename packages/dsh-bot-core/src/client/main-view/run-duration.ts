export type DurationUnit = "hour" | "minute" | "second"

export interface DurationPart {
  readonly unit: DurationUnit
  readonly value: number
}

const SECONDS_PER_MINUTE = 60
const SECONDS_PER_HOUR = 3600

export function durationParts(ms: number): readonly DurationPart[] {
  const total = Math.max(0, Math.floor(ms / 1000))
  const hours = Math.floor(total / SECONDS_PER_HOUR)
  const minutes = Math.floor(total / SECONDS_PER_MINUTE) % 60
  const parts: DurationPart[] = []
  if (hours > 0) parts.push({ unit: "hour", value: hours })
  if (total >= SECONDS_PER_MINUTE) parts.push({ unit: "minute", value: minutes })
  parts.push({ unit: "second", value: total % SECONDS_PER_MINUTE })
  return parts
}
