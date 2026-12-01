export const OVERVIEW_CHARS = 2000
export const PAGE_CHARS = 8000

export interface TextPage {
  readonly text: string
  readonly offset: number
  readonly end: number
  readonly total: number
  readonly next: number | undefined
}

export type PageOutcome =
  | { readonly kind: "page"; readonly page: TextPage }
  | { readonly kind: "past-end"; readonly offset: number; readonly total: number }

function slice(points: readonly string[], offset: number, size: number): TextPage {
  const end = Math.min(points.length, offset + size)
  return {
    text: points.slice(offset, end).join(""),
    offset,
    end,
    total: points.length,
    next: end < points.length ? end : undefined,
  }
}

export const firstPage = (text: string, size: number): TextPage => slice([...text], 0, size)

export function pageAt(text: string, offset: number, size: number): PageOutcome {
  const points = [...text]
  if (offset > 0 && offset >= points.length) {
    return { kind: "past-end", offset, total: points.length }
  }
  return { kind: "page", page: slice(points, offset, size) }
}

export function windowAround(text: string, from: number, size: number): TextPage {
  const points = [...text]
  return slice(points, Math.max(0, Math.min(from, points.length - size)), size)
}
