import { afterEach, describe, expect, it, vi } from "vitest"
import { createProgressWatch } from "../src/host/operator/progress"

const later = (ms: number, work: () => void) => {
  const timer = setTimeout(work, ms)
  return () => clearTimeout(timer)
}

describe("the progress watch", () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it("stops when nothing moves in time, and waits again after each move", async () => {
    vi.useFakeTimers()
    const watch = createProgressWatch(1000, later)
    await vi.advanceTimersByTimeAsync(999)
    expect(watch.stopped).toBe(false)
    watch.touch()
    await vi.advanceTimersByTimeAsync(999)
    expect(watch.stopped).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(watch.stopped).toBe(true)
    expect(watch.signal.aborted).toBe(true)
    watch.dispose()
  })

  it("does not stop once it is disposed", async () => {
    vi.useFakeTimers()
    const watch = createProgressWatch(1000, later)
    watch.dispose()
    await vi.advanceTimersByTimeAsync(5000)
    expect(watch.stopped).toBe(false)
    expect(watch.signal.aborted).toBe(false)
  })
})
