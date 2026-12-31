export const KNOWN_PROBLEMS = [
  "not_in_control",
  "busy",
  "cancelled",
  "interrupted",
  "take_failed",
  "lost",
  "no_text_field",
  "text_unconfirmed",
  "screen_changed",
  "ui_not_idle",
  "ui_not_ready",
] as const

export type KnownProblem = (typeof KNOWN_PROBLEMS)[number]

export const knownProblem = (code: string): KnownProblem | undefined =>
  KNOWN_PROBLEMS.find((known) => known === code)
