export const foldName = (name: string) => name.normalize("NFKC").toLowerCase()

export const normalizeName = (name: string) => name.normalize("NFKC")

export interface FoldedText {
  readonly text: string
  readonly origin: readonly number[]
  readonly length: number
}

function folded(original: string, fold: (text: string) => string): FoldedText {
  let text = ""
  const origin: number[] = []
  let offset = 0
  for (const point of original) {
    const next = fold(point)
    text += next
    for (let unit = 0; unit < next.length; unit++) origin.push(offset)
    offset += point.length
  }
  return { text, origin, length: original.length }
}

export const foldText = (original: string): FoldedText => folded(original, foldName)

export const normalizeText = (original: string): FoldedText => folded(original, normalizeName)

export function originalRange(folded: FoldedText, start: number, end: number) {
  const from = folded.origin[start] ?? folded.length
  const to = end >= folded.text.length ? folded.length : (folded.origin[end] ?? folded.length)
  return { start: from, end: to }
}
