import type { MainTimelinePosition } from "../../shared/main-view"
import type { Observable } from "../observable"
import {
  type AckCandidate,
  type AckState,
  acknowledgeFailed,
  evaluateAck,
  INITIAL_ACK,
  observeManual,
  ownerSent,
} from "./ack"
import { type Attention, attended } from "./attention"

export interface AckLoopOptions {
  readonly attention: Observable<Attention>
  readonly manual: () => boolean | undefined
  readonly candidate: () => AckCandidate | undefined
  readonly order: () => readonly MainTimelinePosition[]
  readonly send: (candidate: AckCandidate) => Promise<void>
  readonly now?: () => number
  readonly later?: (ms: number, callback: () => void) => () => void
}

export interface AckLoop {
  reevaluate(): void
  observeReading(): void
  ownerSent(): void
  dispose(): void
}

function schedule(ms: number, callback: () => void): () => void {
  const timer = setTimeout(callback, ms)
  return () => clearTimeout(timer)
}

export function createAckLoop(options: AckLoopOptions): AckLoop {
  const now = options.now ?? (() => Date.now())
  const later = options.later ?? schedule
  let state: AckState = INITIAL_ACK
  let cancel: (() => void) | undefined
  let disposed = false

  const clear = () => {
    cancel?.()
    cancel = undefined
  }

  const run = (): void => {
    if (disposed) return
    const result = evaluateAck(state, {
      candidate: options.candidate(),
      attended: attended(options.attention.getSnapshot()),
      order: options.order(),
      now: now(),
    })
    state = result.state
    clear()
    if (result.waitMs !== undefined) {
      cancel = later(result.waitMs, () => {
        cancel = undefined
        run()
      })
    }
    if (result.send !== undefined) {
      const candidate = result.send
      void Promise.resolve()
        .then(() => options.send(candidate))
        .then(
          () => undefined,
          () => {
            state = acknowledgeFailed(state, candidate)
          },
        )
    }
  }

  const stop = options.attention.subscribe(run)
  return {
    reevaluate: run,
    observeReading() {
      state = observeManual(state, options.manual())
      run()
    },
    ownerSent() {
      state = ownerSent(state)
      run()
    },
    dispose() {
      disposed = true
      clear()
      stop()
    },
  }
}
