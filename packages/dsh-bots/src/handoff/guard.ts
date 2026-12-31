import type { ToolResult } from "@loutres/dsh-connectors/contract"
import type { ControlNotice } from "./control"

export const USER_IN_CONTROL = "USER_IN_CONTROL"

export function userInControl(what: string): Error {
  return new Error(
    `${USER_IN_CONTROL}: a person is operating ${what} now. Do not retry in a loop; continue with other work or ask them to hand it back.`,
  )
}

export function withNotices(
  result: ToolResult,
  notices: readonly ControlNotice[],
  texts: Readonly<Record<ControlNotice, string>>,
): ToolResult {
  if (notices.length === 0) return result
  const lines = notices.map((notice) => texts[notice])
  return {
    ...result,
    text: [...lines, ...(result.text === undefined ? [] : [result.text])].join("\n\n"),
  }
}
