import { BASE_DELAY_MS, nextDelay, pause } from "../backoff"
import type { Observable } from "../observable"
import { type RetryNow, retryNow } from "../retry-now"
import type { StreamHandle } from "../types"

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

export interface FollowOptions<T> {
  readonly generation: Observable<object | undefined>
  readonly retry?: RetryNow
  open(): StreamHandle<T>
  item(value: T): void
  lost(message: string | undefined): void
}

export function followStream<T>(options: FollowOptions<T>): () => void {
  const retry = options.retry ?? retryNow
  let disposed = false
  let stop: (() => void) | undefined
  void (async () => {
    let backoff = BASE_DELAY_MS
    while (!disposed) {
      const attempt = options.generation.getSnapshot()
      let failure: string | undefined
      try {
        const handle = options.open()
        stop = () => handle.dispose()
        for await (const value of handle) {
          if (disposed) return
          backoff = BASE_DELAY_MS
          options.item(value)
        }
      } catch (error) {
        failure = messageOf(error)
      } finally {
        stop = undefined
      }
      if (disposed) return
      options.lost(failure)
      const wake = await pause(backoff, options.generation, attempt, retry)
      backoff = wake === "retry" ? BASE_DELAY_MS : nextDelay(backoff)
    }
  })()
  return () => {
    disposed = true
    stop?.()
  }
}
