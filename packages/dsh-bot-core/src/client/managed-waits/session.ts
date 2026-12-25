import type {
  SessionReference,
  SessionRetainOptions,
  SessionTarget,
  SubagentAddress,
} from "../dsh/session"

export const MANAGED_WAIT_SOURCE = "botCoreManagedWait"

export interface ManagedWaitSessionFace {
  retain(target: SessionTarget, options: SessionRetainOptions): SessionReference
  subagentAddress(sessionId: string): SubagentAddress | undefined
}

export interface ManagedWaitHold {
  readonly reference: SessionReference
  release(): void
}

export function holdManagedWaitSession(
  sessions: ManagedWaitSessionFace,
  sessionId: string,
): ManagedWaitHold {
  const target = sessions.subagentAddress(sessionId) ?? sessionId
  const reference = sessions.retain(target, {
    source: MANAGED_WAIT_SOURCE,
    facets: { conversation: true },
  })
  let released = false
  return {
    reference,
    release() {
      if (released) return
      released = true
      reference.release()
    },
  }
}
