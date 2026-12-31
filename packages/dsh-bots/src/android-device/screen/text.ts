import { TYPED_TEXT_LIMITS } from "../contract"

export type TextProblem = "empty" | "unsupported" | "too-long" | "too-many-lines"

const TYPEABLE = /^(?:\n|[^\p{Cc}\p{Cs}])*$/u

export function textProblem(value: string): TextProblem | null {
  if (value === "") return "empty"
  if (!TYPEABLE.test(value)) return "unsupported"
  if (value.length > TYPED_TEXT_LIMITS.characters) return "too-long"
  return value.split("\n").length - 1 > TYPED_TEXT_LIMITS.lineBreaks ? "too-many-lines" : null
}
