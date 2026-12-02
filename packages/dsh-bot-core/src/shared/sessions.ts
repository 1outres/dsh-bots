export const BOT_SESSION_KINDS = [
  "main",
  "web",
  "delegated",
  "schedule",
  "subagent",
  "curator",
] as const

export type BotSessionKind = (typeof BOT_SESSION_KINDS)[number]

export const WORKING_SESSION_KINDS = [
  "main",
  "web",
  "delegated",
  "schedule",
] as const satisfies readonly BotSessionKind[]

export type WorkingSessionKind = (typeof WORKING_SESSION_KINDS)[number]

export const isWorkingSession = (kind: string): kind is WorkingSessionKind =>
  (WORKING_SESSION_KINDS as readonly string[]).includes(kind)

export const CONVERSING_SESSION_KINDS = [
  "main",
  "web",
] as const satisfies readonly WorkingSessionKind[]

export type ConversingSessionKind = (typeof CONVERSING_SESSION_KINDS)[number]

export const isConversingSession = (kind: string): kind is ConversingSessionKind =>
  (CONVERSING_SESSION_KINDS as readonly string[]).includes(kind)
