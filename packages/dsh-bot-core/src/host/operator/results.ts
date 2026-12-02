import { z } from "zod"
import type { OperatorCommandOutcome, OperatorGoal, OperatorGoalRef } from "./contract"

const refSchema = z.object({ id: z.string().min(1), revision: z.number().int().positive() })

const forkSchema = z.object({ sessionId: z.string().min(1) })

const createdSchema = z.object({ ref: refSchema })

const viewSchema = refSchema.extend({
  objective: z.string(),
  phase: z.enum(["active", "paused", "blocked", "complete"]),
  blockedReason: z.object({ code: z.string(), message: z.string() }).optional(),
  maxGoalRounds: z.number().int().positive(),
  roundsStarted: z.number().int().nonnegative(),
})

const executionSchema = z
  .object({
    result: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("success"), text: z.string().optional() }),
      z.object({ kind: z.literal("error"), text: z.string() }),
    ]),
  })
  .optional()

function parsed<T>(schema: z.ZodType<T, unknown>, value: unknown, endpoint: string): T {
  const result = schema.safeParse(value)
  if (result.success) return result.data
  const issue = result.error.issues[0]
  const at = issue?.path.length ? `${issue.path.join(".")}: ` : ""
  throw new Error(
    `DSH's ${endpoint} returned a value of an unexpected shape: ${at}${issue?.message ?? "invalid"}`,
  )
}

export const forkedSessionOf = (value: unknown): string =>
  parsed(forkSchema, value, "session/fork").sessionId

export const createdGoalOf = (value: unknown): OperatorGoalRef =>
  parsed(createdSchema, value, "goals/create").ref

export const clearedGoalOf = (value: unknown): OperatorGoalRef =>
  parsed(refSchema, value, "goals/clear")

export function changedGoalOf(value: unknown, endpoint: string): OperatorGoal {
  const view = parsed(viewSchema, value, endpoint)
  return {
    id: view.id,
    revision: view.revision,
    objective: view.objective,
    phase: view.phase,
    ...(view.blockedReason === undefined ? {} : { blockedReason: view.blockedReason.message }),
    rounds: view.roundsStarted,
    maxRounds: view.maxGoalRounds,
  }
}

export function commandOutcomeOf(value: unknown): OperatorCommandOutcome {
  const execution = parsed(executionSchema, value, "commands/execute")
  if (execution === undefined) return { kind: "unknown" }
  const { result } = execution
  if (result.kind === "error") return { kind: "error", text: result.text }
  return result.text === undefined ? { kind: "success" } : { kind: "success", text: result.text }
}
