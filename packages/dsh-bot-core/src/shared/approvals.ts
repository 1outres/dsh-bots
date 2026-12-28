import type {
  ApprovalToken,
  ConnectorJson,
  ConnectorPreview,
} from "@loutres/dsh-connectors/contract"

export type ConnectorDecision = "approve" | "reject"

export function connectorToolName(connectorId: string, tool: string): string {
  return `${connectorId}_${tool}`
}

export type ConnectorDecisionOrigin =
  | { readonly kind: "web" }
  | {
      readonly kind: "channel"
      readonly channelId: string
      readonly channelName: string
      readonly person: string
    }

export interface ConnectorDecisionRecord {
  readonly decision: ConnectorDecision
  readonly origin: ConnectorDecisionOrigin
  readonly at: number
}

export type ConnectorActionState =
  | "pending"
  | "approved"
  | "executing"
  | "succeeded"
  | "failed"
  | "interrupted"
  | "rejected"
  | "expired"
  | "cancelled"
  | "dropped"

export const CONNECTOR_ACTION_STATES: readonly ConnectorActionState[] = [
  "pending",
  "approved",
  "executing",
  "succeeded",
  "failed",
  "interrupted",
  "rejected",
  "expired",
  "cancelled",
]

export const TERMINAL_ACTION_STATES: readonly ConnectorActionState[] = [
  "succeeded",
  "failed",
  "interrupted",
  "rejected",
  "expired",
  "cancelled",
]

export function isTerminalActionState(state: ConnectorActionState): boolean {
  return TERMINAL_ACTION_STATES.includes(state)
}

export type ConnectorActionStatus =
  | { readonly state: "pending" }
  | { readonly state: "approved"; readonly decision: ConnectorDecisionRecord }
  | {
      readonly state: "executing"
      readonly decision: ConnectorDecisionRecord
      readonly startedAt: number
    }
  | {
      readonly state: "succeeded"
      readonly decision: ConnectorDecisionRecord
      readonly startedAt: number
      readonly finishedAt: number
      readonly result: ConnectorJson
      readonly text?: string
    }
  | {
      readonly state: "failed"
      readonly decision: ConnectorDecisionRecord
      readonly startedAt?: number
      readonly finishedAt: number
      readonly reason: string
    }
  | {
      readonly state: "interrupted"
      readonly decision: ConnectorDecisionRecord
      readonly startedAt: number
      readonly finishedAt: number
    }
  | { readonly state: "rejected"; readonly decision: ConnectorDecisionRecord }
  | { readonly state: "expired"; readonly finishedAt: number }
  | { readonly state: "cancelled"; readonly finishedAt: number }
  | { readonly state: "dropped"; readonly finishedAt: number; readonly reason: string }

export interface ConnectorAction {
  readonly id: string
  readonly botId: string
  readonly connectorId: string
  readonly tool: string
  readonly args: ConnectorJson
  readonly preview: ConnectorPreview
  readonly snapshot?: ConnectorJson
  readonly connectionId?: string
  readonly entryId?: string
  readonly token?: ApprovalToken
  readonly sessionId: string
  readonly createdAt: number
  readonly expiresAt: number
  readonly status: ConnectorActionStatus
}

export interface ConnectorActionChange {
  readonly botId: string
  readonly action: ConnectorAction
}

export const CONNECTOR_DECISIONS: readonly ConnectorDecision[] = ["approve", "reject"]

export function isDecidable(state: ConnectorActionState): boolean {
  return state === "pending"
}

export interface ConnectorActionView {
  readonly id: string
  readonly botId: string
  readonly connector: {
    readonly id: string
    readonly name?: string
  }
  readonly tool: string
  readonly toolName: string
  readonly args: ConnectorJson
  readonly preview: ConnectorPreview
  readonly createdAt: number
  readonly expiresAt: number
  readonly status: ConnectorActionStatus
}

export type ConnectorDecisionRefusal = "not-approver" | "not-found" | "settled" | "closed"

export type ConnectorDecisionResult =
  | { readonly accepted: true; readonly action: ConnectorActionView }
  | { readonly accepted: false; readonly reason: "settled"; readonly action: ConnectorActionView }
  | { readonly accepted: false; readonly reason: Exclude<ConnectorDecisionRefusal, "settled"> }

export interface BotConnectorActionsSnapshot {
  readonly botId: string
  readonly actions: readonly ConnectorActionView[]
}

export interface ConnectorWaitingSnapshot {
  readonly waiting: Readonly<Record<string, number>>
}

export interface BotConnectorActionsApi {
  watch(botId: string, signal?: AbortSignal): AsyncIterable<BotConnectorActionsSnapshot>
  watchWaiting(signal?: AbortSignal): AsyncIterable<ConnectorWaitingSnapshot>
  decide(
    botId: string,
    actionId: string,
    decision: ConnectorDecision,
    requestId: string,
  ): Promise<ConnectorDecisionResult>
}
