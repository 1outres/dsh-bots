import { describe, expect, it, vi } from "vitest"
import type { AckCandidate } from "../src/client/reading/ack"
import { createAckLoop } from "../src/client/reading/ack-loop"
import {
  type AttentionDocument,
  type AttentionWindow,
  createAttentionStore,
} from "../src/client/reading/attention"
import type { MainTimelinePosition } from "../src/shared/main-view"

class FakeDocument implements AttentionDocument {
  hidden = false
  focused = true
  private listeners = new Set<() => void>()
  hasFocus(): boolean {
    return this.focused
  }
  addEventListener(_type: string, listener: () => void): void {
    this.listeners.add(listener)
  }
  removeEventListener(_type: string, listener: () => void): void {
    this.listeners.delete(listener)
  }
  change(): void {
    for (const listener of [...this.listeners]) listener()
  }
}

class FakeWindow implements AttentionWindow {
  private listeners = new Set<() => void>()
  addEventListener(_type: string, listener: () => void): void {
    this.listeners.add(listener)
  }
  removeEventListener(_type: string, listener: () => void): void {
    this.listeners.delete(listener)
  }
  change(): void {
    for (const listener of [...this.listeners]) listener()
  }
}

const position = (seq: number): MainTimelinePosition => ({ sessionId: "m", seq })
const order = [position(1), position(2), position(3)]
const candidate = (seq: number): AckCandidate => ({ through: position(seq), revision: 0 })

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe("the acknowledgement loop", () => {
  it("evaluates again when the tab becomes visible after items arrived while hidden", async () => {
    const doc = new FakeDocument()
    const win = new FakeWindow()
    const attention = createAttentionStore(doc, win)
    let current: AckCandidate | undefined = candidate(1)
    let now = 0
    const timers: { ms: number; callback: () => void }[] = []
    const send = vi.fn(async () => {})
    const loop = createAckLoop({
      attention,
      manual: () => false,
      candidate: () => current,
      order: () => order,
      send,
      now: () => now,
      later: (ms, callback) => {
        const timer = { ms, callback }
        timers.push(timer)
        return () => {
          const index = timers.indexOf(timer)
          if (index !== -1) timers.splice(index, 1)
        }
      },
    })
    loop.reevaluate()
    expect(send).not.toHaveBeenCalled()

    doc.hidden = true
    doc.change()
    current = candidate(2)
    loop.reevaluate()
    expect(send).not.toHaveBeenCalled()

    doc.hidden = false
    doc.focused = true
    doc.change()
    expect(timers).toHaveLength(1)
    expect(timers[0]?.ms).toBe(400)
    now = 400
    timers[0]?.callback()
    await settle()
    expect(send).toHaveBeenCalledWith(candidate(2))
    loop.dispose()
    attention.dispose()
  })

  it("does not acknowledge while the manual mark holds, until the owner sends", async () => {
    const doc = new FakeDocument()
    const win = new FakeWindow()
    const attention = createAttentionStore(doc, win)
    let manual = false
    let now = 0
    const timers: (() => void)[] = []
    const send = vi.fn(async () => {})
    const loop = createAckLoop({
      attention,
      manual: () => manual,
      candidate: () => candidate(2),
      order: () => order,
      send,
      now: () => now,
      later: (_ms, callback) => {
        timers.push(callback)
        return () => {
          const index = timers.indexOf(callback)
          if (index !== -1) timers.splice(index, 1)
        }
      },
    })
    loop.observeReading()
    manual = true
    loop.observeReading()
    expect(timers).toHaveLength(0)
    loop.ownerSent()
    expect(timers).toHaveLength(1)
    now = 400
    timers[0]?.()
    await settle()
    expect(send).toHaveBeenCalledTimes(1)
    loop.dispose()
    attention.dispose()
  })
})
