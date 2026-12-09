export type LinkSegment =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "link"; readonly href: string; readonly text: string }

const URL_PATTERN = /https?:\/\/[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]+/gu
const TRAILING_PUNCTUATION = /[.,;:!?']+$/u
const BRACKETS = [
  ["(", ")"],
  ["[", "]"],
] as const

const count = (text: string, char: string) => text.split(char).length - 1

function endsUnmatched(text: string): boolean {
  return BRACKETS.some(
    ([open, close]) => text.endsWith(close) && count(text, close) > count(text, open),
  )
}

function trimmed(match: string): string {
  let url = match
  for (;;) {
    const stripped = url.replace(TRAILING_PUNCTUATION, "")
    const next = endsUnmatched(stripped) ? stripped.slice(0, -1) : stripped
    if (next === url) return url
    url = next
  }
}

export function linkSegments(text: string): readonly LinkSegment[] {
  const segments: LinkSegment[] = []
  let rest = 0
  const textUntil = (end: number) => {
    if (end > rest) segments.push({ kind: "text", text: text.slice(rest, end) })
    rest = end
  }
  for (const match of text.matchAll(URL_PATTERN)) {
    const url = trimmed(match[0])
    if (!URL.canParse(url)) continue
    textUntil(match.index)
    segments.push({ kind: "link", href: url, text: url })
    rest = match.index + url.length
  }
  textUntil(text.length)
  return segments
}
