import { createStore, type Observable } from "./observable"

export interface ElementSeats extends Observable<Readonly<Record<string, HTMLElement>>> {
  offer(key: string, element: HTMLElement): () => void
}

export function createElementSeats(): ElementSeats {
  const seats = createStore<Readonly<Record<string, HTMLElement>>>({})
  return {
    getSnapshot: seats.getSnapshot,
    subscribe: seats.subscribe,
    offer(key, element) {
      seats.update((current) => ({ ...current, [key]: element }))
      return () => {
        if (seats.getSnapshot()[key] !== element) return
        seats.update(({ [key]: _released, ...rest }) => rest)
      }
    },
  }
}
