import type { Select } from "./conversation"

interface ChatToolHead {
  readonly callId: string
  readonly name: string
  readonly subCalls: readonly ChatToolBlock[]
}

export interface ChatPreparingCall extends ChatToolHead {
  readonly phase: "preparing"
}

export interface ChatStartedCall extends ChatToolHead {
  readonly phase: "start"
  readonly argsRaw: string
}

export interface ChatToolResult extends ChatToolHead {
  readonly kind: "tool-result"
}

export type ChatToolBlock = ChatPreparingCall | ChatStartedCall | ChatToolResult

export interface ChatToolData {
  readonly root: ChatToolBlock
}

export interface ChatNodeView {
  readonly kind: string
  readonly data: unknown
}

export interface ChatSnapshotView {
  readonly nodes: {
    values(): readonly ChatNodeView[]
  }
}

export const TOOL_CALL_NODE = "tool-call"

export function toolRootOf(node: ChatNodeView): ChatToolBlock | undefined {
  return node.kind === TOOL_CALL_NODE ? (node.data as ChatToolData).root : undefined
}

export interface ApprovalDetailOwner {
  readonly callId: string
}

export interface ApprovalDetailRuntime extends ApprovalDetailOwner {
  readonly useChat: Select<ChatSnapshotView>
}
