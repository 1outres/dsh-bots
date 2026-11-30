import type { ConnectionAttemptState, ConnectionAttemptView } from "../../shared/connections"

export const ATTEMPT_TTL_MS = 10 * 60_000
const ENDED_KEPT_MS = 10 * 60_000
export const MAX_ATTEMPTS = 20

type StateKind = ConnectionAttemptState["kind"]

const LIVE: readonly StateKind[] = ["waiting", "exchanging", "step", "submitting"]

export interface SignInAttempt {
  view: ConnectionAttemptView
}

export interface SignInAttemptsDeps<T extends SignInAttempt> {
  expires(attempt: T): boolean
  expired(attempt: T): void
  now(): number
  later(ms: number, work: () => void): () => void
}

export interface SignInAttempts<T extends SignInAttempt> {
  add(attempt: T): void
  get(attemptId: string): T | undefined
  find(match: (attempt: T) => boolean): T | undefined
  all(): readonly T[]
  move(attempt: T, state: ConnectionAttemptState): void
  settle(attempt: T, state: ConnectionAttemptState): void
  views(): readonly ConnectionAttemptView[]
  subscribe(listener: () => void): () => void
  dispose(): void
}

export function isLiveAttempt(view: ConnectionAttemptView): boolean {
  return LIVE.includes(view.state.kind)
}

export function createSignInAttempts<T extends SignInAttempt>(
  deps: SignInAttemptsDeps<T>,
): SignInAttempts<T> {
  const entries = new Map<string, { attempt: T; cancel: () => void }>()
  const listeners = new Set<() => void>()
  const changed = () => {
    for (const listener of [...listeners]) listener()
  }
  const settle = (attempt: T, state: ConnectionAttemptState) => {
    const entry = entries.get(attempt.view.id)
    if (entry?.attempt !== attempt) return
    entry.cancel()
    attempt.view = { ...attempt.view, state }
    entry.cancel = deps.later(ENDED_KEPT_MS, () => {
      entries.delete(attempt.view.id)
      changed()
    })
    changed()
  }
  const makeRoom = () => {
    const ended = [...entries.values()]
      .filter((entry) => !isLiveAttempt(entry.attempt.view))
      .sort((a, b) => a.attempt.view.startedAt - b.attempt.view.startedAt)
    while (entries.size >= MAX_ATTEMPTS) {
      const oldest = ended.shift()
      if (oldest === undefined) {
        throw new Error(`${MAX_ATTEMPTS} sign-ins are running; finish or cancel one of them first`)
      }
      oldest.cancel()
      entries.delete(oldest.attempt.view.id)
    }
  }
  return {
    add(attempt) {
      makeRoom()
      const entry = {
        attempt,
        cancel: deps.later(ATTEMPT_TTL_MS, () => {
          if (entries.get(attempt.view.id)?.attempt !== attempt) return
          if (!deps.expires(attempt)) return
          deps.expired(attempt)
          settle(attempt, {
            kind: "failed",
            reason: { en: "the sign-in expired", ja: "サインインの期限が切れました" },
            at: deps.now(),
          })
        }),
      }
      entries.set(attempt.view.id, entry)
      changed()
    },
    get: (attemptId) => entries.get(attemptId)?.attempt,
    find: (match) => [...entries.values()].find((entry) => match(entry.attempt))?.attempt,
    all: () => [...entries.values()].map((entry) => entry.attempt),
    move(attempt, state) {
      if (entries.get(attempt.view.id)?.attempt !== attempt) return
      attempt.view = { ...attempt.view, state }
      changed()
    },
    settle,
    views: () =>
      [...entries.values()]
        .map((entry) => entry.attempt.view)
        .sort((a, b) => b.startedAt - a.startedAt),
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    dispose() {
      for (const entry of entries.values()) entry.cancel()
      entries.clear()
      changed()
      listeners.clear()
    },
  }
}
