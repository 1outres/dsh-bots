export interface IdempotencyRules {
  readonly ttlMs: number
  readonly maxEntries: number
}

export interface Idempotency {
  run<T>(
    scope: string,
    id: string,
    work: () => Promise<T>,
    remember: (result: T) => boolean,
  ): Promise<T>
}

interface Entry {
  readonly at: number
  readonly promise: Promise<unknown>
}

export interface IdempotencyDeps {
  now(): number
  readonly rules: IdempotencyRules
}

export function createIdempotency(deps: IdempotencyDeps): Idempotency {
  const byScope = new Map<string, Map<string, Entry>>()

  const entriesOf = (scope: string): Map<string, Entry> => {
    const existing = byScope.get(scope)
    if (existing !== undefined) return existing
    const created = new Map<string, Entry>()
    byScope.set(scope, created)
    return created
  }

  const sweep = (entries: Map<string, Entry>, now: number) => {
    for (const [id, entry] of entries) {
      if (now - entry.at < deps.rules.ttlMs) continue
      entries.delete(id)
    }
  }

  const forget = (entries: Map<string, Entry>, id: string, promise: Promise<unknown>) => {
    if (entries.get(id)?.promise === promise) entries.delete(id)
  }

  return {
    run<T>(
      scope: string,
      id: string,
      work: () => Promise<T>,
      remember: (result: T) => boolean,
    ): Promise<T> {
      const now = deps.now()
      const entries = entriesOf(scope)
      sweep(entries, now)
      const existing = entries.get(id)
      if (existing !== undefined) return existing.promise as Promise<T>
      const promise = work()
      entries.set(id, { at: now, promise })
      for (const oldest of entries.keys()) {
        if (entries.size <= deps.rules.maxEntries) break
        if (oldest !== id) entries.delete(oldest)
      }
      void promise
        .then((result) => {
          if (!remember(result)) forget(entries, id, promise)
        })
        .catch(() => forget(entries, id, promise))
      return promise
    },
  }
}

export const BOT_REQUEST_RULES: IdempotencyRules = {
  ttlMs: 10 * 60 * 1000,
  maxEntries: 200,
}
