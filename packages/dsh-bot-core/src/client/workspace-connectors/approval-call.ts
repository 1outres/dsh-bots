import { ACCOUNT_ARGUMENT } from "../../shared/connectors"
import {
  type ChatSnapshotView,
  type ChatStartedCall,
  type ChatToolBlock,
  toolRootOf,
} from "../dsh/approval"
import type { FoldLimits } from "../text-fold"
import type { WorkspaceConnectorToolsState } from "./tools"

export const ARGUMENT_FOLD: FoldLimits = { chars: 200, lines: 4 }

export interface ApprovalArgument {
  readonly key: string
  readonly text: string
}

export type ApprovalCall = Pick<ChatStartedCall, "name" | "argsRaw">

function startedIn(block: ChatToolBlock, callId: string): ChatStartedCall | undefined {
  if (block.callId === callId)
    return "phase" in block && block.phase === "start" ? block : undefined
  for (const child of block.subCalls) {
    const found = startedIn(child, callId)
    if (found !== undefined) return found
  }
  return undefined
}

export function startedCallOf(
  snapshot: ChatSnapshotView,
  callId: string,
): ChatStartedCall | undefined {
  for (const node of snapshot.nodes.values()) {
    const root = toolRootOf(node)
    const found = root === undefined ? undefined : startedIn(root, callId)
    if (found !== undefined) return found
  }
  return undefined
}

const textOf = (value: unknown) =>
  typeof value === "string" ? value : JSON.stringify(value, null, 2)

function parsedObject(argsRaw: string): Readonly<Record<string, unknown>> | undefined {
  let parsed: unknown
  try {
    parsed = JSON.parse(argsRaw)
  } catch {
    return undefined
  }
  return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
    ? (parsed as Readonly<Record<string, unknown>>)
    : undefined
}

export function approvalArgumentsOf(argsRaw: string): readonly ApprovalArgument[] | undefined {
  const args = parsedObject(argsRaw)
  if (args === undefined) return undefined
  const keys = Object.keys(args)
  const ordered = keys.includes(ACCOUNT_ARGUMENT)
    ? [ACCOUNT_ARGUMENT, ...keys.filter((key) => key !== ACCOUNT_ARGUMENT)]
    : keys
  return ordered.map((key) => ({ key, text: textOf(args[key]) }))
}

export function workspaceArgumentsOf(
  call: ApprovalCall | undefined,
  tools: WorkspaceConnectorToolsState,
): readonly ApprovalArgument[] | undefined {
  if (call === undefined || tools.status !== "ready" || !tools.tools.has(call.name)) {
    return undefined
  }
  return approvalArgumentsOf(call.argsRaw)
}
