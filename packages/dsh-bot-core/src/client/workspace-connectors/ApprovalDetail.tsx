import { useMemo } from "react"
import type { ApprovalDetailRuntime } from "../dsh/approval"
import { approvalCommandOf } from "../dsh/approval-command"
import { useObservable } from "../hooks"
import type { Observable } from "../observable"
import type { Translate } from "../types"
import { ApprovalArguments } from "./ApprovalArguments"
import { startedCallOf, workspaceArgumentsOf } from "./approval-call"
import type { WorkspaceConnectorToolsState } from "./tools"

export interface ApprovalDetailFace {
  readonly tools: Observable<WorkspaceConnectorToolsState>
}

export interface ApprovalDetailProps extends ApprovalDetailRuntime, ApprovalDetailFace {
  readonly t: Translate
}

export function ApprovalDetail({ callId, useChat, t, tools }: ApprovalDetailProps) {
  const names = useObservable(tools)
  const name = useChat((snapshot) => startedCallOf(snapshot, callId)?.name)
  const argsRaw = useChat((snapshot) => startedCallOf(snapshot, callId)?.argsRaw)
  const command = useChat((snapshot) => approvalCommandOf(snapshot, callId))
  const args = useMemo(
    () =>
      workspaceArgumentsOf(
        name === undefined || argsRaw === undefined ? undefined : { name, argsRaw },
        names,
      ),
    [name, argsRaw, names],
  )
  if (args !== undefined) return <ApprovalArguments t={t} arguments={args} />
  return command ?? null
}
