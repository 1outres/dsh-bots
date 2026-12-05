import { SLOT } from "../dsh/slots"
import type { Observable } from "../observable"
import { APPROVAL_DETAIL_PRIORITY } from "../slot-priority"
import type { ClientContext } from "../types"
import { ApprovalDetail, type ApprovalDetailFace } from "../workspace-connectors/ApprovalDetail"
import type { WorkspaceConnectorToolsState } from "../workspace-connectors/tools"
import { NAMESPACE } from "./plugin"

const unregistered = () => {}

export function wireApprovalDetail(
  ctx: ClientContext,
  tools: Observable<WorkspaceConnectorToolsState>,
): void {
  const face: ApprovalDetailFace = { tools }
  const register = () => {
    try {
      return ctx.slots.register(
        {
          name: SLOT.approvalDetail,
          priority: APPROVAL_DETAIL_PRIORITY,
          locale: NAMESPACE,
          inject: () => face,
        },
        ApprovalDetail,
      )
    } catch (error) {
      console.error(
        `bot-core: the approval detail registration was refused at priority ${APPROVAL_DETAIL_PRIORITY}, so approval cards show DSH's own detail`,
        error,
      )
      return unregistered
    }
  }
  ctx.effect(
    () => ctx.slots.inject(SLOT.approvalDetail, register),
    "bot-core: the arguments in the approval card of a Workspace connector call",
  )
}
