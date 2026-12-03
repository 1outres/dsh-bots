import {
  type FoldedText,
  foldName,
  foldText,
  normalizeName,
  normalizeText,
  originalRange,
} from "../text-fold"
import type { NoteCatalog } from "./catalog"
import { linksIn } from "./links"
import { characters, standsAlone } from "./names"
import { dateTitle, validDate } from "./note"

export const MIN_NAME_CHARACTERS = 2

export interface Range {
  readonly start: number
  readonly end: number
}

export interface NoteName {
  readonly key: string
  readonly ids: readonly string[]
  readonly exact: boolean
}

export type NameTable = readonly NoteName[]

const LATIN = /\p{Script=Latin}/u

function namedIds(
  catalog: NoteCatalog,
  except: string | undefined,
  name: string,
): readonly string[] {
  return catalog
    .named(name)
    .filter((named) => named !== except && catalog.note(named)?.type !== "daily")
}

function namesOf(
  catalog: NoteCatalog,
  except: string | undefined,
  keyOf: (name: string) => string,
  exactOf: (name: string) => boolean,
): NameTable {
  const table: NoteName[] = []
  const seen = new Set<string>()
  for (const id of catalog.ids()) {
    const note = catalog.note(id)
    if (note === undefined || note.type === "daily" || id === except) continue
    for (const name of [note.title, ...note.aliases]) {
      if (characters(name) < MIN_NAME_CHARACTERS) continue
      const exact = exactOf(name)
      const marker = `${exact ? "exact" : "folded"}:${keyOf(name)}`
      if (seen.has(marker)) continue
      seen.add(marker)
      table.push({ key: keyOf(name), ids: namedIds(catalog, except, name), exact })
    }
  }
  return table
}

export function nameTable(catalog: NoteCatalog, except?: string): NameTable {
  return namesOf(catalog, except, foldName, () => false)
}

export function suggestionNameTable(catalog: NoteCatalog, except?: string): NameTable {
  return namesOf(
    catalog,
    except,
    (name) => (LATIN.test(name) ? normalizeName(name) : foldName(name)),
    (name) => LATIN.test(name),
  )
}

interface Found {
  readonly start: number
  readonly end: number
  readonly key: string
  readonly ids: readonly string[]
}

function scan(
  body: string,
  names: NameTable,
  prepare: (text: string) => FoldedText,
): readonly Found[] {
  if (names.length === 0) return []
  const byFirst = new Map<string, NoteName[]>()
  for (const entry of names) {
    const first = entry.key.slice(0, 1)
    const list = byFirst.get(first) ?? []
    list.push(entry)
    byFirst.set(first, list)
  }
  for (const list of byFirst.values()) list.sort((a, b) => b.key.length - a.key.length)
  const found: Found[] = []
  const folded = prepare(body)
  const { text } = folded
  for (let index = 0; index < text.length; ) {
    const entry = (byFirst.get(text.slice(index, index + 1)) ?? []).find(
      (name) =>
        text.startsWith(name.key, index) && standsAlone(text, index, index + name.key.length),
    )
    if (entry === undefined) {
      index += 1
      continue
    }
    found.push({
      ...originalRange(folded, index, index + entry.key.length),
      key: entry.key,
      ids: entry.ids,
    })
    index += entry.key.length
  }
  return found
}

const overlaps = (a: Range, b: Range) => a.start < b.end && b.start < a.end

function namesIn(body: string, table: NameTable): readonly Found[] {
  const lists = [
    scan(
      body,
      table.filter((entry) => !entry.exact),
      foldText,
    ),
    scan(
      body,
      table.filter((entry) => entry.exact),
      normalizeText,
    ),
  ]
  const sorted = lists
    .flat()
    .sort((a, b) => a.start - b.start || b.end - b.start - (a.end - a.start))
  const kept: Found[] = []
  for (const found of sorted) {
    if (kept.some((other) => overlaps(other, found))) continue
    kept.push(found)
  }
  return kept.sort((a, b) => a.start - b.start)
}

const DATES = [
  /(?<![0-9])([0-9]{4})-([0-9]{2})-([0-9]{2})(?![0-9])/gu,
  /(?<![0-9])([0-9]{4})年([0-9]{1,2})月([0-9]{1,2})日/gu,
]

function datesIn(folded: FoldedText): readonly Found[] {
  const found: Found[] = []
  for (const pattern of DATES) {
    for (const match of folded.text.matchAll(pattern)) {
      const [year, month, day] = [match[1], match[2], match[3]].map(Number) as [
        number,
        number,
        number,
      ]
      if (!validDate(year, month, day)) continue
      found.push({
        ...originalRange(folded, match.index, match.index + match[0].length),
        key: dateTitle(year, month, day),
        ids: [],
      })
    }
  }
  return found
}

export type SuggestionTarget =
  | { readonly kind: "notes"; readonly ids: readonly string[] }
  | { readonly kind: "date"; readonly title: string }

export interface Suggestion {
  readonly label: string
  readonly start: number
  readonly end: number
  readonly text: string
  readonly target: SuggestionTarget
}

const inside = (found: Range, ranges: readonly Range[]) =>
  ranges.some((range) => found.start >= range.start && found.end <= range.end)

export function suggestLinks(
  body: string,
  added: readonly Range[],
  table: NameTable,
): readonly Suggestion[] {
  const links = linksIn(body)
  const dates = datesIn(foldText(body))
  const candidates = [
    ...dates.map((found) => ({ found, target: { kind: "date", title: found.key } as const })),
    ...namesIn(body, table)
      .filter((found) => !dates.some((date) => overlaps(date, found)))
      .map((found) => ({
        found,
        target: { kind: "notes", ids: found.ids } as const,
      })),
  ]
    .filter(({ found }) => inside(found, added) && !links.some((link) => overlaps(link, found)))
    .sort((a, b) => a.found.start - b.found.start)
  const seen = new Set<string>()
  const suggestions: Suggestion[] = []
  for (const { found, target } of candidates) {
    const key = `${target.kind}:${found.key}`
    if (seen.has(key)) continue
    seen.add(key)
    suggestions.push({
      label: `L${suggestions.length + 1}`,
      start: found.start,
      end: found.end,
      text: body.slice(found.start, found.end),
      target,
    })
  }
  return suggestions
}

export interface Mention {
  readonly text: string
  readonly ids: readonly string[]
}

export const MAX_MENTIONS = 10

export function mentionsIn(message: string, table: NameTable): readonly Mention[] {
  const seen = new Set<string>()
  const mentions: Mention[] = []
  for (const found of namesIn(message, table)) {
    if (seen.has(found.key)) continue
    seen.add(found.key)
    mentions.push({ text: message.slice(found.start, found.end), ids: found.ids })
    if (mentions.length === MAX_MENTIONS) break
  }
  return mentions
}
