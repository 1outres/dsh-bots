import { describe, expect, it } from "vitest"
import { localeFormat } from "../src/client/locale-format"
import { calendarDays, dayLabel, nextDayStart } from "../src/client/main-view/days"
import { t } from "./support/client"

const format = localeFormat(t)
const at = (year: number, month: number, day: number, hour = 12) =>
  new Date(year, month - 1, day, hour, 30).getTime()

describe("nextDayStart", () => {
  it("is the next local midnight", () => {
    const next = new Date(nextDayStart(at(2026, 12, 10, 23)))
    expect([next.getFullYear(), next.getMonth(), next.getDate()]).toEqual([2026, 11, 11])
    expect([next.getHours(), next.getMinutes(), next.getSeconds()]).toEqual([0, 0, 0])
  })

  it("moves forward from exactly midnight", () => {
    const midnight = new Date(2026, 11, 10).getTime()
    expect(nextDayStart(midnight)).toBe(new Date(2026, 11, 11).getTime())
  })
})

describe("calendarDays and dayLabel", () => {
  it("names today and yesterday, and the day after they pass", () => {
    const before = calendarDays(at(2026, 12, 10), format.dayOf)
    expect(dayLabel(t, format, before, format.dayOf(at(2026, 12, 10)))).toBe("mainView.today")
    expect(dayLabel(t, format, before, format.dayOf(at(2026, 12, 9)))).toBe("mainView.yesterday")
    expect(dayLabel(t, format, before, format.dayOf(at(2026, 12, 8)))).toBe(
      format.day(format.dayOf(at(2026, 12, 8))),
    )
    const after = calendarDays(at(2026, 12, 11, 0), format.dayOf)
    expect(dayLabel(t, format, after, format.dayOf(at(2026, 12, 10)))).toBe("mainView.yesterday")
    expect(dayLabel(t, format, after, format.dayOf(at(2026, 12, 9)))).toBe(
      format.day(format.dayOf(at(2026, 12, 9))),
    )
  })
})
