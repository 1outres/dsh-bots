export interface ProgressWatch {
  readonly signal: AbortSignal
  readonly stopped: boolean
  touch(): void
  dispose(): void
}

export type Later = (ms: number, work: () => void) => () => void

export function createProgressWatch(ms: number, later: Later): ProgressWatch {
  const controller = new AbortController()
  let stopped = false
  let cancel: (() => void) | undefined
  const stop = () => {
    stopped = true
    controller.abort(new Error("no progress"))
  }
  const arm = () => {
    cancel = later(ms, stop)
  }
  arm()
  return {
    signal: controller.signal,
    get stopped() {
      return stopped
    },
    touch() {
      if (stopped) return
      cancel?.()
      arm()
    },
    dispose() {
      cancel?.()
    },
  }
}
