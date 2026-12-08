import type { ConnectorJson } from "@1outres/dsh-bot-core"
import type { z } from "zod"
import type { RedmineRun } from "../access"

export function snapshotOf<S extends z.ZodType>(
  schema: S,
  snapshot: ConnectorJson | undefined,
): z.infer<S> {
  if (snapshot === undefined) throw new Error("the action has no snapshot of what it acts on")
  const parsed = schema.safeParse(snapshot)
  if (!parsed.success) throw new Error("the action's snapshot is not one this connector made")
  return parsed.data
}

export function approvedSnapshot<S extends z.ZodType>(
  schema: S,
  run: RedmineRun,
): z.infer<S> | undefined {
  switch (run.trigger.kind) {
    case "call":
      return undefined
    case "approval":
      return snapshotOf(schema, run.trigger.snapshot)
  }
}

export function shownSnapshot<S extends z.ZodType>(schema: S, run: RedmineRun): z.infer<S> {
  switch (run.trigger.kind) {
    case "call":
      throw new Error("only an approved action has a snapshot to check")
    case "approval":
      return snapshotOf(schema, run.trigger.snapshot)
  }
}
