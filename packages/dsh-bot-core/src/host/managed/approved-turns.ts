export interface ApprovedTurns {
  grant(botId: string, mainSessionId: string, turn: number): void
  granted(mainSessionId: string, turn: number): boolean
  hold(botId: string): () => void
  approved(botId: string): boolean
  ended(mainSessionId: string): void
  subscribe(listener: () => void): () => void
}

interface TurnGrant {
  readonly botId: string
  readonly turn: number
}

export function createApprovedTurns(): ApprovedTurns {
  const turns = new Map<string, TurnGrant>()
  const holds = new Map<string, number>()
  const listeners = new Set<() => void>()
  const changed = () => {
    for (const listener of [...listeners]) listener()
  }
  const holding = (botId: string) => holds.get(botId) ?? 0
  return {
    grant(botId, mainSessionId, turn) {
      turns.set(mainSessionId, { botId, turn })
      changed()
    },
    granted: (mainSessionId, turn) => turns.get(mainSessionId)?.turn === turn,
    hold(botId) {
      holds.set(botId, holding(botId) + 1)
      if (holding(botId) === 1) changed()
      let released = false
      return () => {
        if (released) return
        released = true
        const left = holding(botId) - 1
        if (left === 0) {
          holds.delete(botId)
          changed()
        } else {
          holds.set(botId, left)
        }
      }
    },
    approved: (botId) =>
      holding(botId) > 0 || [...turns.values()].some((grant) => grant.botId === botId),
    ended(mainSessionId) {
      if (turns.delete(mainSessionId)) changed()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
