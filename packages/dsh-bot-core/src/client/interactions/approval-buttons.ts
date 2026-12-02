import type { BotApprovalAction } from "../../shared/interactions"

const ACTION_ORDER: readonly BotApprovalAction[] = ["reject", "allow-once", "allow-turn", "always"]

export interface ApprovalButtons {
  readonly actions: readonly BotApprovalAction[]
  readonly primary: BotApprovalAction
}

export function approvalButtonsOf(offered: readonly BotApprovalAction[]): ApprovalButtons {
  return {
    actions: ACTION_ORDER.filter((action) => offered.includes(action)),
    primary: offered.includes("always") ? "always" : "allow-once",
  }
}
