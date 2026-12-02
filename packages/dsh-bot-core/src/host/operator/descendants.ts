export interface KnownDescendants {
  remember(rootId: string, sessionIds: readonly string[]): boolean
  of(rootId: string): readonly string[]
  keep(rootIds: ReadonlySet<string>): void
}

export function createKnownDescendants(): KnownDescendants {
  const known = new Map<string, Set<string>>()
  return {
    remember(rootId, sessionIds) {
      const held = known.get(rootId) ?? new Set<string>()
      known.set(rootId, held)
      const before = held.size
      for (const sessionId of sessionIds) held.add(sessionId)
      return held.size !== before
    },
    of(rootId) {
      const held = known.get(rootId)
      return held === undefined ? [] : [...held]
    },
    keep(rootIds) {
      for (const rootId of [...known.keys()]) {
        if (!rootIds.has(rootId)) known.delete(rootId)
      }
    },
  }
}
