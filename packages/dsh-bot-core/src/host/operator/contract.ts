export type OperatorRoute =
  | { readonly via: "main" }
  | { readonly via: "peer"; readonly peerMessages: readonly string[] }

export interface OperatorImage {
  readonly kind: "image"
  readonly name: string
  readonly mediaType: string
  readonly data: Uint8Array
}

export type OperatorAttachment =
  | { readonly kind: "file"; readonly name: string; readonly data: Uint8Array }
  | OperatorImage

export type OperatorMode = "queue" | "steer"

export interface OperatorMessage {
  readonly botId: string
  readonly sessionId: string
  readonly route: OperatorRoute
  readonly text: string
  readonly attachments: readonly OperatorAttachment[]
  readonly mode: OperatorMode
}

export interface OperatorSubagentMessage {
  readonly botId: string
  readonly sessionId: string
  readonly route: OperatorRoute
  readonly text: string
  readonly images: readonly OperatorImage[]
  readonly mode: OperatorMode
}

export interface OperatorTarget {
  readonly botId: string
  readonly sessionId: string
  readonly route: OperatorRoute
}

export type OperatorInterrupt = OperatorTarget

export type OperatorQueueAction =
  | { readonly kind: "edit"; readonly text: string }
  | { readonly kind: "remove" }
  | { readonly kind: "steer" }

export interface OperatorQueueChange extends OperatorTarget {
  readonly itemId: string
  readonly action: OperatorQueueAction
}

export interface OperatorFork extends OperatorTarget {
  readonly atSeq?: number
}

export interface OperatorRename extends OperatorTarget {
  readonly title: string
}

export interface OperatorGoalRef {
  readonly id: string
  readonly revision: number
}

export type OperatorGoalChange =
  | { readonly kind: "create"; readonly objective: string; readonly maxRounds?: number }
  | {
      readonly kind: "edit"
      readonly ref: OperatorGoalRef
      readonly objective?: string
      readonly maxRounds?: number
    }
  | {
      readonly kind: "pause" | "resume" | "complete" | "clear"
      readonly ref: OperatorGoalRef
    }

export interface OperatorGoalRequest extends OperatorTarget {
  readonly change: OperatorGoalChange
}

export interface OperatorGoal extends OperatorGoalRef {
  readonly objective: string
  readonly phase: "active" | "paused" | "blocked" | "complete"
  readonly blockedReason?: string
  readonly rounds: number
  readonly maxRounds: number
}

export type OperatorGoalOutcome =
  | { readonly kind: "created"; readonly ref: OperatorGoalRef }
  | { readonly kind: "changed"; readonly goal: OperatorGoal }
  | { readonly kind: "cleared"; readonly ref: OperatorGoalRef }

export interface OperatorCommand extends OperatorTarget {
  readonly line: string
}

export type OperatorCommandOutcome =
  | { readonly kind: "unknown" }
  | { readonly kind: "success"; readonly text?: string }
  | { readonly kind: "error"; readonly text: string }
