export const BOT_TOOL_EXECUTIONS = ["native", "ptc"] as const

export type BotToolExecution = (typeof BOT_TOOL_EXECUTIONS)[number]

export const DEFAULT_TOOL_EXECUTION: BotToolExecution = "native"

export function isToolExecution(value: unknown): value is BotToolExecution {
  return BOT_TOOL_EXECUTIONS.some((execution) => execution === value)
}

export function parseToolExecution(value: unknown): BotToolExecution {
  if (!isToolExecution(value)) {
    throw new Error(
      `the tool execution must be ${BOT_TOOL_EXECUTIONS.map((execution) => `"${execution}"`).join(" or ")}`,
    )
  }
  return value
}
