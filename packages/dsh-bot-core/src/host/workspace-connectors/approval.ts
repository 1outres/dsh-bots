import type { Agent } from "@deepseek-ai/dsh-agent"
import { ToolCallId } from "@deepseek-ai/dsh-llm/brand"
import type { ApprovalOutcome, ApprovalRequest } from "@deepseek-ai/dsh-user-approval"
import type { DshApprovalOutcome, DshLocalized } from "../interactions/dsh"

export interface WorkspaceApprovalRequest {
  readonly agent: Agent
  readonly toolName: string
  readonly callId: string
  readonly reason: string
  readonly displayReason: DshLocalized
  readonly signal: AbortSignal
}

export interface WorkspaceApprovals {
  request(request: WorkspaceApprovalRequest): Promise<DshApprovalOutcome>
}

export interface WorkspaceApprovalService {
  request(request: ApprovalRequest): Promise<ApprovalOutcome>
}

export function createWorkspaceApprovals(service: WorkspaceApprovalService): WorkspaceApprovals {
  return {
    request(question) {
      return service.request({
        agent: question.agent,
        toolName: question.toolName,
        callId: ToolCallId(question.callId),
        reason: question.reason,
        displayReason: question.displayReason,
        signal: question.signal,
      })
    },
  }
}
