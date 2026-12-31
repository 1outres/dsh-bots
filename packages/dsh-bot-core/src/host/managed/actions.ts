export type SessionGoalChange = "create" | "edit" | "pause" | "resume" | "complete" | "clear"

export type SessionQueueChange = "edit" | "remove" | "steer"

export type SessionStartAction = {
  readonly kind: "start"
  readonly title: string
  readonly instruction: string
  readonly fastMode?: true
}

export type SessionAction =
  | SessionStartAction
  | {
      readonly kind: "send"
      readonly message: string
      readonly mode: "queue" | "steer"
      readonly subagent?: string
    }
  | { readonly kind: "read"; readonly subagent?: string }
  | { readonly kind: "answer"; readonly interactionId: string }
  | { readonly kind: "stop"; readonly subagent?: string }
  | { readonly kind: "fetch"; readonly attachmentId: string; readonly subagent?: string }
  | { readonly kind: "release" }
  | { readonly kind: "fast-mode"; readonly enabled: boolean }
  | {
      readonly kind: "queue"
      readonly itemId: string
      readonly change: SessionQueueChange
      readonly message?: string
    }
  | { readonly kind: "continue" }
  | { readonly kind: "archive" }
  | { readonly kind: "unarchive" }
  | { readonly kind: "fork"; readonly title: string; readonly atMessage?: string }
  | { readonly kind: "rename"; readonly title: string }
  | {
      readonly kind: "goal"
      readonly change: SessionGoalChange
      readonly objective?: string
      readonly maxRounds?: number
    }
  | { readonly kind: "command"; readonly line: string }

export const RUNNING_ACTIONS: ReadonlySet<SessionAction["kind"]> = new Set([
  "send",
  "continue",
  "queue",
  "goal",
  "command",
])

export const HOST_TRAFFIC_ACTIONS: ReadonlySet<SessionAction["kind"]> = new Set([
  ...RUNNING_ACTIONS,
  "answer",
  "fork",
])
