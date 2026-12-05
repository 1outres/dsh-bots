import { type ChatSnapshotView, toolRootOf } from "./approval"

export interface ApprovalToolCall {
  readonly callId: string
  readonly name: string
  readonly argsRaw: string
}

export function commandOf(call: ApprovalToolCall | undefined): string | undefined {
  if (call === undefined) return undefined
  try {
    const args = JSON.parse(call.argsRaw) as Record<string, unknown>
    const command = call.name === "terminal_send" ? args.text : args.command
    return typeof command === "string" && command.length > 0 ? command : undefined
  } catch {
    return undefined
  }
}

export function approvalCommandOf(snapshot: ChatSnapshotView, callId: string): string | undefined {
  for (const node of snapshot.nodes.values()) {
    const root = toolRootOf(node)
    if (
      root !== undefined &&
      root.callId === callId &&
      !("kind" in root) &&
      root.phase === "start"
    ) {
      return commandOf(root)
    }
  }
  return undefined
}
