import type { MessageKey } from "./i18n"
import type { Translate } from "./types"

export const FORMAT_LOCALE_KEY = "format.locale" satisfies MessageKey

export type PluralKey = {
  [Key in MessageKey]: Key extends `${infer Base}.other`
    ? `${Base}.one` extends MessageKey
      ? Base
      : never
    : never
}[MessageKey]

export function browserTimeZone(): string {
  return new Intl.DateTimeFormat().resolvedOptions().timeZone
}

export type InstantStyle = "dateTime" | "time" | "clock"

export type RelativeKind = "elapsed" | "remaining" | "seconds"

export type RelativeUnit = "second" | "minute" | "hour" | "day"

export type RelativePhrase = "justNow" | "withinMinute"

export type RelativeParts =
  | { readonly kind: "amount"; readonly value: number; readonly unit: RelativeUnit }
  | { readonly kind: "phrase"; readonly phrase: RelativePhrase }

export interface LocaleFormat {
  readonly locale: string
  instant(at: number, style: InstantStyle): string
  relative(at: number, now: number, kind: RelativeKind): string
  count(key: PluralKey, count: number, params?: CountParams): string
  number(value: number): string
  month(month: string): string
  day(date: string): string
  weekday(index: number): string
  dayOf(at: number): string
}

export type CountParams = Readonly<Record<string, unknown>> & { readonly count?: never }

const INSTANT_OPTIONS: { readonly [Style in InstantStyle]: Intl.DateTimeFormatOptions } = {
  dateTime: { dateStyle: "medium", timeStyle: "short" },
  time: { timeStyle: "medium" },
  clock: { timeStyle: "short" },
}

const CALENDAR_OPTIONS = {
  month: { year: "numeric", month: "long", timeZone: "UTC" },
  day: { dateStyle: "full", timeZone: "UTC" },
  weekday: { weekday: "short", timeZone: "UTC" },
} as const satisfies Readonly<Record<string, Intl.DateTimeFormatOptions>>

interface Formatters {
  readonly instants: { readonly [Style in InstantStyle]: Intl.DateTimeFormat }
  readonly calendar: { readonly [Kind in keyof typeof CALENDAR_OPTIONS]: Intl.DateTimeFormat }
  readonly relative: Intl.RelativeTimeFormat
  readonly plural: Intl.PluralRules
  readonly number: Intl.NumberFormat
}

const formatters = new Map<string, Formatters>()

const DAY_PARTS = new Intl.DateTimeFormat("en-CA", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
})

function formattersOf(locale: string): Formatters {
  const known = formatters.get(locale)
  if (known !== undefined) return known
  const created: Formatters = {
    instants: {
      dateTime: new Intl.DateTimeFormat(locale, INSTANT_OPTIONS.dateTime),
      time: new Intl.DateTimeFormat(locale, INSTANT_OPTIONS.time),
      clock: new Intl.DateTimeFormat(locale, INSTANT_OPTIONS.clock),
    },
    calendar: {
      month: new Intl.DateTimeFormat(locale, CALENDAR_OPTIONS.month),
      day: new Intl.DateTimeFormat(locale, CALENDAR_OPTIONS.day),
      weekday: new Intl.DateTimeFormat(locale, CALENDAR_OPTIONS.weekday),
    },
    relative: new Intl.RelativeTimeFormat(locale, { numeric: "always" }),
    plural: new Intl.PluralRules(locale),
    number: new Intl.NumberFormat(locale),
  }
  formatters.set(locale, created)
  return created
}

const SECOND_MS = 1000
const MINUTE_MS = 60 * SECOND_MS

const CALENDAR_DATE = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/u

function calendarInstant(value: string): number {
  const match = CALENDAR_DATE.exec(value)
  if (match === null) throw new Error(`not a calendar date: ${value}`)
  return Date.UTC(
    Number(match[1]),
    Number(match[2]) - 1,
    match[3] === undefined ? 1 : Number(match[3]),
  )
}

const SUNDAY_MS = Date.UTC(1970, 0, 4)
const DAY_MS = 86_400_000

const RELATIVE_PHRASE_KEYS = {
  justNow: "format.relative.justNow",
  withinMinute: "format.relative.withinMinute",
} as const satisfies { readonly [Phrase in RelativePhrase]: MessageKey }

function amount(value: number, unit: RelativeUnit): RelativeParts {
  return { kind: "amount", value, unit }
}

function phrase(name: RelativePhrase): RelativeParts {
  return { kind: "phrase", phrase: name }
}

function wholeUnitsDown(sign: 1 | -1, span: number): RelativeParts {
  const minutes = Math.floor(span / MINUTE_MS)
  if (minutes < 60) return amount(sign * minutes, "minute")
  const hours = Math.floor(minutes / 60)
  if (hours < 48) return amount(sign * hours, "hour")
  return amount(sign * Math.floor(hours / 24), "day")
}

const RELATIVE_RULES: { readonly [Kind in RelativeKind]: (ms: number) => RelativeParts } = {
  elapsed: (ms) => (-ms < MINUTE_MS ? phrase("justNow") : wholeUnitsDown(-1, -ms)),
  remaining: (ms) => (ms < MINUTE_MS ? phrase("withinMinute") : wholeUnitsDown(1, ms)),
  seconds: (ms) => amount((ms < 0 ? -1 : 1) * Math.ceil(Math.abs(ms) / SECOND_MS), "second"),
}

function relativeParts(at: number, now: number, kind: RelativeKind): RelativeParts {
  return RELATIVE_RULES[kind](at - now)
}

export function localeFormat(t: Translate): LocaleFormat {
  const locale = t(FORMAT_LOCALE_KEY)
  const intl = formattersOf(locale)
  return {
    locale,
    instant: (at, style) => intl.instants[style].format(at),
    relative: (at, now, kind) => {
      const parts = relativeParts(at, now, kind)
      return parts.kind === "amount"
        ? intl.relative.format(parts.value, parts.unit)
        : t(RELATIVE_PHRASE_KEYS[parts.phrase])
    },
    count: (key, count, params) =>
      t(`${key}.${intl.plural.select(count)}`, { count: intl.number.format(count), ...params }),
    number: (value) => intl.number.format(value),
    month: (month) => intl.calendar.month.format(calendarInstant(month)),
    day: (date) => intl.calendar.day.format(calendarInstant(date)),
    weekday: (index) => intl.calendar.weekday.format(SUNDAY_MS + index * DAY_MS),
    dayOf: (at) => DAY_PARTS.format(at),
  }
}
