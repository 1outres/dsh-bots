export interface ChatSource<T> {
  getSnapshot(): T
  subscribe(listener: () => void): () => void
}

export type UseChat<Snapshot> = <T>(selector: (snapshot: Snapshot) => T) => T

export interface ChatContentBlock {
  readonly type: string
  readonly text?: string
}

interface ChatCallHead {
  readonly callId: string
  readonly name: string
  readonly subCalls: readonly ChatCall[]
}

export interface ChatPreparingCall extends ChatCallHead {
  readonly phase: "preparing"
  readonly turn: number
}

export interface ChatStartedCall extends ChatCallHead {
  readonly phase: "start"
  readonly turn: number
  readonly argsRaw: string
}

export interface ChatSettledCall extends ChatCallHead {
  readonly kind: "tool-result"
  readonly isError: boolean
  readonly error?: { readonly name: string; readonly code: string }
  readonly call: { readonly name: string; readonly argsRaw: string } | null
  readonly content: readonly ChatContentBlock[]
  readonly meta?: unknown
}

export type ChatRunningCall = ChatPreparingCall | ChatStartedCall

export type ChatCall = ChatRunningCall | ChatSettledCall

export type ChatAssistantBlock =
  | { readonly kind: "text" | "reasoning"; readonly text: string }
  | {
      readonly kind: "tool-call"
      readonly callId: string
      readonly name: string
      readonly argsRaw: string
    }
  | { readonly kind: "image" | "other" }

export interface ChatAssistantStep {
  readonly status: "running" | "settled" | "interrupted"
  readonly turn: number
  readonly step: number
  readonly blocks: readonly ChatAssistantBlock[]
}

export interface ChatToolData {
  readonly root: ChatCall
}

export interface ChatTurnData {
  readonly "assistant-step": ChatAssistantStep
  readonly "tool-call": ChatToolData
}

export type ChatTurnDataKind = keyof ChatTurnData

export interface ChatPartial {
  readonly turn: number
  readonly step: number
  readonly blocks: readonly ChatAssistantBlock[]
}

export interface TurnChatSnapshot {
  readonly nodes: {
    turnDataSource<Kind extends ChatTurnDataKind>(
      turn: number,
      kind: Kind,
    ): ChatSource<readonly ChatTurnData[Kind][]>
  }
  readonly legacy: {
    readonly partial: ChatPartial | null
    readonly runningCalls: readonly ChatRunningCall[]
  }
}

export type UseTurnChat = UseChat<TurnChatSnapshot>
