import { followStream } from "../approvals/follow"
import { createStore, type Observable } from "../observable"
import type { RemoteMount } from "../remote"

export interface InquiryWaitingStore extends Observable<Readonly<Record<string, number>>> {
  dispose(): void
}

const NONE: Readonly<Record<string, number>> = {}

export function watchInquiryWaiting(
  mount: Promise<RemoteMount>,
  generation: Observable<object | undefined>,
): InquiryWaitingStore {
  const state = createStore<Readonly<Record<string, number>>>(NONE)
  let disposed = false
  let stop: (() => void) | undefined
  void mount.then((mounted) => {
    if (disposed || mounted.status === "failed") return
    const remote = mounted.remote.botInquiries
    stop = followStream({
      generation,
      open: () => remote.watchWaiting(),
      item: (snapshot) => state.set(snapshot.waiting),
      lost: () => {},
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
