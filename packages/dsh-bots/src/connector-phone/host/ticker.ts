export interface TickerDeps {
  readonly everyMs: number
  work(): Promise<void>
  later(ms: number, work: () => void): () => void
  warn(message: string): void
}

export interface Ticker {
  poke(): void
  stop(): void
}

export function createTicker(deps: TickerDeps): Ticker {
  let state: "idle" | "working" | "again" | "stopped" = "idle"
  let cancel: () => void = () => {}

  const stopped = () => state === "stopped"

  const run = async () => {
    try {
      await deps.work()
    } catch (error) {
      if (!stopped()) {
        deps.warn(`could not check the phones: ${error instanceof Error ? error.message : error}`)
      }
    }
    if (stopped()) return
    const again = state === "again"
    state = "idle"
    if (again) poke()
    else cancel = deps.later(deps.everyMs, poke)
  }

  const poke = () => {
    switch (state) {
      case "idle":
        cancel()
        state = "working"
        void run()
        return
      case "working":
        state = "again"
        return
      case "again":
      case "stopped":
        return
    }
  }

  return {
    poke,
    stop() {
      state = "stopped"
      cancel()
    },
  }
}
