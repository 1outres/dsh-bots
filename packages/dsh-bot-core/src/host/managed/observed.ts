import { z } from "zod"

const statsSchema = z.object({
  turns: z.number(),
  steps: z.number(),
  llmMs: z.number(),
  toolMs: z.number(),
  ttftMs: z.number(),
  ttftSteps: z.number(),
  decodeMs: z.number(),
  decodeTokens: z.number(),
})

const selectionSchema = z.object({
  provider: z.string(),
  model: z.string(),
  reasoningEffort: z.string().optional(),
})

const goalSchema = z.object({
  goal: z.object({
    id: z.string(),
    revision: z.number(),
    objective: z.string(),
    phase: z.enum(["active", "paused", "blocked", "complete"]),
    blockedReason: z.object({ code: z.string(), message: z.string() }).optional(),
    maxGoalRounds: z.number(),
  }),
  roundsStarted: z.number(),
})

const inboxItemSchema = z.object({
  id: z.string(),
  content: z.array(z.object({ type: z.string(), text: z.string().optional() })),
  source: z.object({ kind: z.string(), principal: z.unknown().optional() }),
})

const catalogEntrySchema = z.object({
  id: z.string(),
  mode: z.enum(["one-shot", "continuable", "external", "unknown"]),
  label: z.string().optional(),
  name: z.string().optional(),
})

const timingSchema = z.object({
  settledMs: z.number(),
  active: z.object({ since: z.number(), through: z.number() }).optional(),
})

const projectionsSchema = z.object({
  sessionStats: statsSchema.optional(),
  modelSelection: z
    .object({ lastUsed: selectionSchema.nullable(), next: selectionSchema.nullable() })
    .optional(),
  goal: goalSchema.nullable().optional(),
  inbox: z
    .object({ "next-turn": z.array(inboxItemSchema), "next-step": z.array(inboxItemSchema) })
    .optional(),
  subagentCatalog: z.array(catalogEntrySchema).optional(),
  subagentTiming: timingSchema.optional(),
})

export type ObservedStats = z.infer<typeof statsSchema>
export type ObservedModel = z.infer<typeof selectionSchema>
export type ObservedGoal = z.infer<typeof goalSchema>
export type ObservedInboxItem = z.infer<typeof inboxItemSchema>
export type ObservedCatalogEntry = z.infer<typeof catalogEntrySchema>
export type ObservedTiming = z.infer<typeof timingSchema>

export interface ObservedModelSelection {
  readonly lastUsed: ObservedModel | null
  readonly next: ObservedModel | null
}

export interface ObservedInbox {
  readonly nextTurn: readonly ObservedInboxItem[]
  readonly nextStep: readonly ObservedInboxItem[]
}

export interface ObservedSession {
  readonly stats?: ObservedStats
  readonly modelSelection?: ObservedModelSelection
  readonly goal?: ObservedGoal | null
  readonly inbox?: ObservedInbox
  readonly catalog?: readonly ObservedCatalogEntry[]
  readonly timing?: ObservedTiming
}

export interface ObservedPressure {
  readonly pressureTokens?: number
  readonly contextWindow?: number
}

export function observedSessionOf(values: unknown): ObservedSession {
  const parsed = projectionsSchema.safeParse(values)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    const at = issue?.path.length ? issue.path.join(".") : "(the projections)"
    throw new Error(
      `DSH's session projections do not have the expected shape: ${at}: ${issue?.message ?? "invalid"}`,
    )
  }
  const { sessionStats, modelSelection, goal, inbox, subagentCatalog, subagentTiming } = parsed.data
  return {
    ...(sessionStats === undefined ? {} : { stats: sessionStats }),
    ...(modelSelection === undefined ? {} : { modelSelection }),
    ...(goal === undefined ? {} : { goal }),
    ...(inbox === undefined
      ? {}
      : { inbox: { nextTurn: inbox["next-turn"], nextStep: inbox["next-step"] } }),
    ...(subagentCatalog === undefined ? {} : { catalog: subagentCatalog }),
    ...(subagentTiming === undefined ? {} : { timing: subagentTiming }),
  }
}
