import type { BotChannelText } from "../../shared/channels"
import type { BotAnswerOrigin, BotApprovalAction } from "../../shared/interactions"
import type { BotSettingApprover } from "../../shared/settings"
import type { InteractionBoard, InteractionPlace } from "./board"

export type OwnerApprovalScope = "once" | "turn"

export interface OwnerApprovalRequest {
  readonly place: InteractionPlace
  readonly question: BotChannelText
  readonly detail: BotChannelText
  readonly signal: AbortSignal
}

export type OwnerApprovalOutcome =
  | {
      readonly kind: "approved"
      readonly by: BotSettingApprover
      readonly scope: OwnerApprovalScope
    }
  | { readonly kind: "rejected" }
  | { readonly kind: "withdrawn" }

export interface OwnerApprovals {
  ask(request: OwnerApprovalRequest): Promise<OwnerApprovalOutcome>
}

export interface OwnerApprovalKind {
  readonly subject: string
  readonly allowLabel: BotChannelText
  readonly ownerOnly: string
  readonly allowTurn: boolean
}

function outcomeOf(
  action: BotApprovalAction,
  by: BotSettingApprover,
): OwnerApprovalOutcome | undefined {
  switch (action) {
    case "allow-once":
      return { kind: "approved", by, scope: "once" }
    case "allow-turn":
      return { kind: "approved", by, scope: "turn" }
    case "reject":
      return { kind: "rejected" }
    case "always":
      return undefined
  }
}

export function createOwnerApprovals(deps: {
  board: Pick<InteractionBoard, "open">
  channelName(channelId: string): string | undefined
  readonly kind: OwnerApprovalKind
}): OwnerApprovals {
  const approverOf = (origin: BotAnswerOrigin): BotSettingApprover | undefined => {
    switch (origin.via) {
      case "web":
        return { kind: "web" }
      case "channel":
        return {
          kind: "channel",
          channelId: origin.channelId,
          channelName: deps.channelName(origin.channelId) ?? origin.channelId,
        }
      case "main":
        return undefined
    }
  }
  return {
    ask({ place, question, detail, signal }) {
      if (signal.aborted) return Promise.resolve({ kind: "withdrawn" })
      return new Promise((resolve) => {
        let settled = false
        const settle = (outcome: OwnerApprovalOutcome) => {
          if (settled) return false
          settled = true
          signal.removeEventListener("abort", abort)
          resolve(outcome)
          return true
        }
        const opened = deps.board.open(
          place,
          (id) => ({
            id,
            kind: "approval",
            subject: deps.kind.subject,
            question,
            detail,
            actions: deps.kind.allowTurn
              ? ["allow-once", "allow-turn", "reject"]
              : ["allow-once", "reject"],
            allowLabel: deps.kind.allowLabel,
            delegated: false,
          }),
          {
            async answer(answer, origin) {
              if (answer.kind !== "approval") {
                return { accepted: false, reason: "invalid", message: "This needs an approval." }
              }
              const by = approverOf(origin)
              if (by === undefined) {
                return { accepted: false, reason: "invalid", message: deps.kind.ownerOnly }
              }
              const outcome = outcomeOf(answer.action, by)
              if (outcome === undefined) {
                return {
                  accepted: false,
                  reason: "invalid",
                  message: `This approval does not offer "${answer.action}".`,
                }
              }
              return settle(outcome)
                ? { accepted: true }
                : {
                    accepted: false,
                    reason: "not-open",
                    message: "This is no longer waiting for an answer.",
                  }
            },
          },
        )
        const abort = () => {
          if (settle({ kind: "withdrawn" })) opened.withdraw()
        }
        signal.addEventListener("abort", abort, { once: true })
      })
    },
  }
}
