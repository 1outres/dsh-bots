import type { ReactNode } from "react"
import type { UseTurnChat } from "./chat"
import type { SessionListState, Translate } from "./context"
import type { RenderFactory } from "./slots"

export interface PhaseSession {
  readonly blank: boolean
  readonly awaitingFirstTurn?: boolean
  readonly running: boolean
  readonly promptAttempted?: boolean
  readonly openState?: string
}

export interface PhaseConversation {
  readonly activeTargets: ReadonlySet<string>
}

export type Select<S> = <T>(selector: (value: S) => T) => T

export interface MainConversationSlotProps {
  readonly t: Translate
  readonly sessionId: string | undefined
  readonly useSession: Select<PhaseSession | undefined>
  readonly useConversation: Select<PhaseConversation | undefined>
  readonly useSessions: Select<SessionListState>
  openWorkspace(workspaceId: string, adopt: (sessionId: string) => void): Promise<void>
  readonly renderFactorySlot: RenderFactory
}

export interface ComposerChainOwner {
  readonly sessionId: string | undefined
  readonly pendingInteraction: { readonly kind: string } | undefined
}

export interface ConversationContentInput {
  readonly variant: "main" | "embedded"
  readonly phase: "settling" | "hero" | "active"
  readonly hero: boolean
  readonly onWorkspaceSelected: (
    workspaceId: string,
    adopt: (sessionId: string) => void,
  ) => Promise<void>
}

export interface ConversationViewsProps {
  readonly useChat: UseTurnChat
  renderSlot(key: string, owner: object): ReactNode
}
