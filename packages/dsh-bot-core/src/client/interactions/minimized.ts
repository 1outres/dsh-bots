import { createStore, type Observable } from "../observable"

export interface MinimizedCards extends Observable<ReadonlySet<string>> {
  set(interactionId: string, minimized: boolean): void
}

export function createMinimizedCards(): MinimizedCards {
  const state = createStore<ReadonlySet<string>>(new Set())
  return {
    getSnapshot: state.getSnapshot,
    subscribe: state.subscribe,
    set(interactionId, minimized) {
      const current = state.getSnapshot()
      if (current.has(interactionId) === minimized) return
      const next = new Set(current)
      if (minimized) next.add(interactionId)
      else next.delete(interactionId)
      state.set(next)
    },
  }
}
