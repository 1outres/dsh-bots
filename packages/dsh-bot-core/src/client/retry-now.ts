export interface RetryNow {
  subscribe(listener: () => void): () => void
  trigger(): void
}

export interface RetrySources {
  readonly window: Pick<EventTarget, "addEventListener" | "removeEventListener"> | undefined
  readonly document:
    | (Pick<EventTarget, "addEventListener" | "removeEventListener"> & {
        readonly visibilityState: string
      })
    | undefined
}

export function createRetryNow(sources: RetrySources): RetryNow {
  const listeners = new Set<() => void>()
  const trigger = () => {
    for (const listener of [...listeners]) listener()
  }
  const onVisibility = () => {
    if (sources.document?.visibilityState === "visible") trigger()
  }
  const attach = () => {
    sources.window?.addEventListener("online", trigger)
    sources.document?.addEventListener("visibilitychange", onVisibility)
  }
  const detach = () => {
    sources.window?.removeEventListener("online", trigger)
    sources.document?.removeEventListener("visibilitychange", onVisibility)
  }
  return {
    trigger,
    subscribe(listener) {
      if (listeners.size === 0) attach()
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
        if (listeners.size === 0) detach()
      }
    },
  }
}

export const retryNow: RetryNow = createRetryNow({
  window: typeof window === "undefined" ? undefined : window,
  document: typeof document === "undefined" ? undefined : document,
})
