import { createStore, type Observable } from "../observable"

export interface UnreadStore extends Observable<Readonly<Record<string, number>>> {
  report(botId: string, count: number): void
}

export function createUnreadStore(): UnreadStore {
  const state = createStore<Readonly<Record<string, number>>>({})
  return {
    getSnapshot: state.getSnapshot,
    subscribe: state.subscribe,
    report(botId, count) {
      state.update((current) => {
        const known = current[botId]
        if (count <= 0) {
          if (known === undefined) return current
          const { [botId]: _removed, ...rest } = current
          return rest
        }
        if (known === count) return current
        return { ...current, [botId]: count }
      })
    },
  }
}
