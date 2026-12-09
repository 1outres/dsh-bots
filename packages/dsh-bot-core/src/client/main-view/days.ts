import type { LocaleFormat } from "../locale-format"
import type { Translate } from "../types"

export interface CalendarDays {
  readonly today: string
  readonly yesterday: string
}

export function startOfDay(at: number): number {
  return new Date(at).setHours(0, 0, 0, 0)
}

export function nextDayStart(at: number): number {
  return new Date(at).setHours(24, 0, 0, 0)
}

export function calendarDays(now: number, dayOf: (at: number) => string): CalendarDays {
  return { today: dayOf(now), yesterday: dayOf(startOfDay(now) - 1) }
}

export function dayLabel(
  t: Translate,
  format: LocaleFormat,
  days: CalendarDays,
  day: string,
): string {
  if (day === days.today) return t("mainView.today")
  if (day === days.yesterday) return t("mainView.yesterday")
  return format.day(day)
}
