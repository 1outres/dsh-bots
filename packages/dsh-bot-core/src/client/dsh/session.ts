import type { Observable } from "../observable"

export interface ScopeBinding {
  readonly key?: unknown
}

export interface PendingInteraction {
  readonly key: string
  readonly kind: string
  readonly sessionId: string
}

export interface SubagentAddress {
  readonly parentSessionId: string
  readonly childSessionId: string
  readonly mode: "one-shot" | "continuable" | "unknown"
}

export type SessionTarget = string | SubagentAddress

export interface SessionReference {
  readonly sessionId: string
  release(): void
}

export interface SessionRetainOptions {
  readonly source: string
  readonly facets?: { readonly conversation?: true }
}

export type PendingInteractionPublisher<T extends PendingInteraction> = (
  interaction: T,
  delegate: () => Promise<void>,
) => () => void

export interface UiSessionFace {
  readonly adapter: {
    readonly current: Observable<ScopeBinding>
  }
  readonly pendingInteractions: Observable<ReadonlyMap<string, PendingInteraction>>
  registerPendingInteraction<T extends PendingInteraction>(
    precedence: (interaction: T) => number,
  ): PendingInteractionPublisher<T>
}
