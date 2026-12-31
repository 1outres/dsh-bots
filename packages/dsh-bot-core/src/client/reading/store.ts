import type { BotReadingSnapshot } from "../../shared/reading"
import { followStream } from "../approvals/follow"
import { createStore, type Observable } from "../observable"
import type { RemoteMount } from "../remote"
import type { ReadingState } from "./state"

export interface ReadingStore extends Observable<ReadingState> {
  dispose(): void
}

export function watchReading(
  mount: Promise<RemoteMount>,
  generation: Observable<object | undefined>,
): ReadingStore {
  const state = createStore<ReadingState>({ status: "loading" })
  let disposed = false
  let stop: (() => void) | undefined
  void mount.then((mounted) => {
    if (disposed) return
    if (mounted.status === "failed") {
      state.set({ status: "failed" })
      return
    }
    const remote = mounted.remote.botReading
    stop = followStream({
      generation,
      open: () => remote.watch(),
      item: (snapshot: BotReadingSnapshot) => state.set({ status: "ready", snapshot }),
      lost: () => {
        if (state.getSnapshot().status !== "ready") state.set({ status: "failed" })
      },
    })
  })
  return {
    getSnapshot: state.getSnapshot,
    subscribe: state.subscribe,
    dispose() {
      disposed = true
      stop?.()
    },
  }
}
