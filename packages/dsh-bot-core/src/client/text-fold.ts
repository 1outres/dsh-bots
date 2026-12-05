export interface FoldLimits {
  readonly chars: number
  readonly lines: number
}

export function foldText(text: string, limits: FoldLimits): string | undefined {
  const lines = text.split("\n")
  if (text.length <= limits.chars && lines.length <= limits.lines) return undefined
  const head = lines.slice(0, limits.lines).join("\n")
  return head.length > limits.chars ? head.slice(0, limits.chars) : head
}
