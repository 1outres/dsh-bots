import type { z } from "zod"

export const MAX_TITLE_LENGTH = 120

export class SessionToolError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "SessionToolError"
  }
}

export function parse<T>(schema: z.ZodType<T, unknown>, args: unknown): T {
  const parsed = schema.safeParse(args ?? {})
  if (parsed.success) return parsed.data
  const issue = parsed.error.issues[0]
  const at = issue?.path.length ? `${issue.path.join(".")}: ` : ""
  throw new SessionToolError(`${at}${issue?.message ?? "invalid arguments"}`)
}
