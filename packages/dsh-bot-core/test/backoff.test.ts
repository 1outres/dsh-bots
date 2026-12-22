import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { followStream } from "../src/client/approvals/follow"
import { BASE_DELAY_MS, MAX_DELAY_MS, nextDelay, pause } from "../src/client/backoff"
import { createStore } from "../src/client/observable"
import { createRetryNow } from "../src/client/retry-now"
import type { StreamHandle } from "../src/client/types"

function target() {
  const events = new EventTarget()
  return Object.assign(events, { visibilityState: "visible" })
}

function sources() {
  return { window: new EventTarget(), document: target() }
}

describe("createRetryNow", () => {
  it("fires when the browser comes online", () => {
    const parts = sources()
    const retry = createRetryNow(parts)
    const listener = vi.fn()
    retry.subscribe(listener)
    parts.window.dispatchEvent(new Event("online"))
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it("fires when the tab becomes visible but not when it is hidden", () => {
    const parts = sources()
    const retry = createRetryNow(parts)
    const listener = vi.fn()
    retry.subscribe(listener)
    parts.document.visibilityState = "hidden"
    parts.document.dispatchEvent(new Event("visibilitychange"))
    expect(listener).not.toHaveBeenCalled()
    parts.document.visibilityState = "visible"
    parts.document.dispatchEvent(new Event("visibilitychange"))
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it("fires on trigger and stops after unsubscribe", () => {
    const parts = sources()
    const retry = createRetryNow(parts)
    const listener = vi.fn()
    const off = retry.subscribe(listener)
    retry.trigger()
    off()
    retry.trigger()
    parts.window.dispatchEvent(new Event("online"))
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it("works without a window or a document", () => {
    const retry = createRetryNow({ window: undefined, document: undefined })
    const listener = vi.fn()
    retry.subscribe(listener)
    retry.trigger()
    expect(listener).toHaveBeenCalledTimes(1)
  })
})

describe("pause", () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it("wakes by the timer, a new generation, or a retry", async () => {
    const generation = createStore<object | undefined>({})
    const since = generation.getSnapshot()
    const retry = createRetryNow({ window: undefined, document: undefined })

    const elapsed = pause(1000, generation, since, retry)
    await vi.advanceTimersByTimeAsync(1000)
    await expect(elapsed).resolves.toBe("elapsed")

    const reconnected = pause(30_000, generation, since, retry)
    generation.set(undefined)
    generation.set({})
    await expect(reconnected).resolves.toBe("reconnected")

    const forced = pause(30_000, generation, generation.getSnapshot(), retry)
    retry.trigger()
    await expect(forced).resolves.toBe("retry")
  })

  it("returns at once when the generation already moved on", async () => {
    const generation = createStore<object | undefined>({})
    const retry = createRetryNow({ window: undefined, document: undefined })
    await expect(pause(30_000, generation, {}, retry)).resolves.toBe("reconnected")
  })

  it("doubles the delay up to the maximum", () => {
    expect(nextDelay(BASE_DELAY_MS)).toBe(2000)
    expect(nextDelay(MAX_DELAY_MS)).toBe(MAX_DELAY_MS)
    expect(nextDelay(20_000)).toBe(MAX_DELAY_MS)
  })
})

describe("followStream", () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  function failing() {
    return vi.fn(
      (): StreamHandle<number> => ({
        dispose() {},
        [Symbol.asyncIterator]: () => ({ next: () => Promise.reject(new Error("cut")) }),
      }),
    )
  }

  it("opens again at once on a retry and starts the backoff over", async () => {
    const retry = createRetryNow({ window: undefined, document: undefined })
    const open = failing()
    const lost = vi.fn()
    const stop = followStream({
      generation: createStore<object | undefined>({}),
      open,
      item: () => {},
      lost,
      retry,
    })
    await vi.advanceTimersByTimeAsync(0)
    expect(open).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1000)
    expect(open).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1500)
    expect(open).toHaveBeenCalledTimes(2)
    retry.trigger()
    await vi.advanceTimersByTimeAsync(0)
    expect(open).toHaveBeenCalledTimes(3)
    await vi.advanceTimersByTimeAsync(1000)
    expect(open).toHaveBeenCalledTimes(4)
    stop()
  })
})
