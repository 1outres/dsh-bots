import type {
  ScreenCapture,
  ScreenClock,
  ScreenDown,
  ScreenFeed,
  ScreenPicture,
  ScreenSource,
} from "./contract"

const PAUSE_MS = 1_000
const STILL_PAUSE_MS = 3_000
const SAME_BEFORE_STILL = 5
const RETRY_MS = [2_000, 4_000, 8_000] as const

const sameView = (one: ScreenPicture, other: ScreenPicture) =>
  one.data === other.data && JSON.stringify(one.outline) === JSON.stringify(other.outline)

type WithoutAge<Item> = Item extends ScreenDown ? Omit<Item, "ageMs"> : never
type Shown = WithoutAge<ScreenDown>

const aged = (item: Shown, now: number): ScreenDown =>
  item.type === "still" || item.type === "same"
    ? { ...item, ageMs: Math.max(0, now - item.takenAt) }
    : item

class Viewer {
  private waiting: Shown | undefined
  private ending: { readonly error?: unknown } | undefined
  private wake: () => void = () => {}

  constructor(private readonly clock: ScreenClock) {}

  show(item: Shown): void {
    this.waiting =
      item.type === "same" && this.waiting?.type === "still"
        ? { ...this.waiting, takenAt: item.takenAt }
        : item
    this.wake()
  }

  end(error?: unknown): void {
    this.ending = error === undefined ? {} : { error }
    this.wake()
  }

  async *items(): AsyncGenerator<ScreenDown> {
    for (;;) {
      const item = this.waiting
      this.waiting = undefined
      if (item !== undefined) {
        yield aged(item, this.clock.now())
      } else if (this.ending !== undefined) {
        if ("error" in this.ending) throw this.ending.error
        return
      } else {
        await new Promise<void>((resolve) => {
          this.wake = resolve
        })
      }
    }
  }
}

class Round {
  readonly giveUp = new AbortController()
  readonly viewers = new Set<Viewer>()
  shown: Shown | undefined
  private nudged = false
  private unchanged = 0
  private goOn: () => void = () => {}

  constructor(
    private readonly source: ScreenSource,
    private readonly clock: ScreenClock,
  ) {}

  nudge(): void {
    this.nudged = true
    this.unchanged = 0
    this.goOn()
  }

  stop(): void {
    this.giveUp.abort()
    this.goOn()
  }

  async run(): Promise<void> {
    let failures = 0
    while (!this.giveUp.signal.aborted) {
      this.nudged = false
      let pause = PAUSE_MS
      try {
        const capture = await this.source.look(this.giveUp.signal)
        if (this.giveUp.signal.aborted) return
        failures = 0
        this.publish(capture)
        if (this.unchanged >= SAME_BEFORE_STILL) pause = STILL_PAUSE_MS
      } catch (error) {
        if (this.giveUp.signal.aborted) return
        const retryInMs = RETRY_MS[failures]
        if (retryInMs === undefined) throw error
        failures += 1
        pause = retryInMs
        const message = error instanceof Error ? error.message : String(error)
        this.tell({ type: "trouble", message, retryInMs })
      }
      await this.rest(pause)
    }
  }

  private publish(capture: ScreenCapture): void {
    if (capture.state !== "running") {
      this.tell({ type: "absent", ...capture })
      return
    }
    const { state: _state, takenAt, ...picture } = capture
    const { shown } = this
    if (shown?.type === "still" && sameView(shown, picture)) {
      this.unchanged += 1
      this.shown = { ...shown, takenAt }
      for (const viewer of this.viewers) viewer.show({ type: "same", takenAt })
      return
    }
    this.tell({ type: "still", takenAt, ...picture })
  }

  private tell(item: Shown): void {
    this.unchanged = 0
    if (JSON.stringify(item) === JSON.stringify(this.shown)) return
    this.shown = item
    for (const viewer of this.viewers) viewer.show(item)
  }

  private async rest(ms: number): Promise<void> {
    if (this.nudged || this.giveUp.signal.aborted) return
    let cancel: () => void = () => {}
    await new Promise<void>((resolve) => {
      this.goOn = resolve
      cancel = this.clock.later(ms, resolve)
    })
    cancel()
  }
}

export function createStillFeed(source: ScreenSource, clock: ScreenClock): ScreenFeed {
  let round: Round | undefined

  const begin = (): Round => {
    const started = new Round(source, clock)
    round = started
    const over = (error?: unknown) => {
      if (round === started) round = undefined
      for (const viewer of started.viewers) viewer.end(error)
    }
    started.run().then(() => over(), over)
    return started
  }

  return {
    async *watch(signal) {
      if (signal.aborted) return
      const viewer = new Viewer(clock)
      const joined = round ?? begin()
      joined.viewers.add(viewer)
      if (joined.shown !== undefined) viewer.show(joined.shown)
      const leave = () => viewer.end()
      signal.addEventListener("abort", leave, { once: true })
      try {
        yield* viewer.items()
      } finally {
        signal.removeEventListener("abort", leave)
        joined.viewers.delete(viewer)
        if (joined.viewers.size === 0) {
          if (round === joined) round = undefined
          joined.stop()
        }
      }
    },
    nudge: () => round?.nudge(),
  }
}
