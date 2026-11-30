import { describe, expect, it } from "vitest"
import {
  type ClosableDomain,
  createStorageLifetime,
  StorageClosedError,
  unexpectedFailures,
} from "../src/host/storage/lifetime"

function deferred<T = void>() {
  let resolve: (value: T) => void = () => {}
  let reject: (error: unknown) => void = () => {}
  const promise = new Promise<T>((done, fail) => {
    resolve = done
    reject = fail
  })
  return { promise, resolve, reject }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

function domain(log: string[], name: string, closing?: Promise<void>): ClosableDomain {
  return {
    close: async () => {
      log.push(`close ${name}`)
      await closing
      log.push(`closed ${name}`)
    },
  }
}

describe("storage lifetime", () => {
  it("runs the jobs of a queue one at a time, in order, and goes on after a failed job", async () => {
    const lifetime = createStorageLifetime()
    const queue = lifetime.queue()
    const log: string[] = []
    const first = deferred()
    const a = queue.run(async () => {
      log.push("a starts")
      await first.promise
      log.push("a ends")
      return "a"
    })
    const b = queue.run(async () => {
      log.push("b")
      throw new Error("b failed")
    })
    const c = queue.run(async () => {
      log.push("c")
      return "c"
    })
    await settle()
    expect(log).toEqual(["a starts"])
    first.resolve()
    await expect(a).resolves.toBe("a")
    await expect(b).rejects.toThrow("b failed")
    await expect(c).resolves.toBe("c")
    expect(log).toEqual(["a starts", "a ends", "b", "c"])
  })

  it("keeps two queues apart", async () => {
    const lifetime = createStorageLifetime()
    const held = deferred()
    const log: string[] = []
    void lifetime.queue().run(() => held.promise)
    await lifetime.queue().run(async () => {
      log.push("other queue")
    })
    expect(log).toEqual(["other queue"])
    held.resolve()
  })

  it("does not finish closing before every domain has closed", async () => {
    const lifetime = createStorageLifetime()
    const log: string[] = []
    const slow = deferred()
    await lifetime.open(async () => domain(log, "a"))
    await lifetime.open(async () => domain(log, "b", slow.promise))
    let closed = false
    const closing = lifetime.close().then(() => {
      closed = true
    })
    await settle()
    expect([...log].sort()).toEqual(["close a", "close b", "closed a"])
    expect(closed).toBe(false)
    slow.resolve()
    await closing
    expect(log.at(-1)).toBe("closed b")
  })

  it("finishes every queued job, each step of it, before it closes a domain", async () => {
    const lifetime = createStorageLifetime()
    const log: string[] = []
    await lifetime.open(async () => domain(log, "peers"))
    const queue = lifetime.queue()
    const step = deferred()
    const running = queue.run(async () => {
      log.push("put group")
      await step.promise
      log.push("put member")
      await settle()
      log.push("put message")
    })
    const waiting = queue.run(async () => {
      log.push("second job")
    })
    const closing = lifetime.close()
    await settle()
    expect(log).toEqual(["put group"])
    step.resolve()
    await closing
    await running
    await waiting
    expect(log).toEqual([
      "put group",
      "put member",
      "put message",
      "second job",
      "close peers",
      "closed peers",
    ])
  })

  it("refuses new work once closing has started, with a StorageClosedError", async () => {
    const lifetime = createStorageLifetime()
    const queue = lifetime.queue()
    const lock = lifetime.lock()
    let opened = false
    const closing = lifetime.close()
    await expect(queue.run(async () => "late")).rejects.toBeInstanceOf(StorageClosedError)
    await expect(lock.run(async () => "late")).rejects.toBeInstanceOf(StorageClosedError)
    await expect(
      lifetime.open(async () => {
        opened = true
        return domain([], "late")
      }),
    ).rejects.toBeInstanceOf(StorageClosedError)
    expect(() => lifetime.queue()).toThrow(StorageClosedError)
    expect(() => lifetime.lock()).toThrow(StorageClosedError)
    expect(opened).toBe(false)
    await closing
  })

  it("closes a domain whose open was still running when closing started, and refuses it", async () => {
    const lifetime = createStorageLifetime()
    const log: string[] = []
    const ready = deferred<ClosableDomain>()
    const opening = lifetime.open(() => ready.promise)
    const closing = lifetime.close()
    await settle()
    ready.resolve(domain(log, "late"))
    await expect(opening).rejects.toBeInstanceOf(StorageClosedError)
    await closing
    expect(log).toEqual(["close late", "closed late"])
  })

  it("does not wait for a running operation of a lock, whose later storage steps are refused", async () => {
    const lifetime = createStorageLifetime()
    const queue = lifetime.queue()
    const lock = lifetime.lock()
    const service = deferred()
    const operation = lock.run(async () => {
      await queue.run(async () => "first step")
      await service.promise
      return queue.run(async () => "second step")
    })
    const waiting = lock.run(async () => "next operation")
    await settle()
    await lifetime.close()
    service.resolve()
    await expect(operation).rejects.toBeInstanceOf(StorageClosedError)
    await expect(waiting).rejects.toBeInstanceOf(StorageClosedError)
  })

  it("runs the operations of a lock one at a time", async () => {
    const lifetime = createStorageLifetime()
    const lock = lifetime.lock()
    const log: string[] = []
    const held = deferred()
    const a = lock.run(async () => {
      log.push("a starts")
      await held.promise
      log.push("a ends")
    })
    const b = lock.run(async () => {
      log.push("b")
    })
    await settle()
    expect(log).toEqual(["a starts"])
    held.resolve()
    await a
    await b
    expect(log).toEqual(["a starts", "a ends", "b"])
  })

  it("closes the other domains when one fails to close, and rejects with every failure", async () => {
    const lifetime = createStorageLifetime()
    const log: string[] = []
    const broken = new Error("disk gone")
    await lifetime.open(async () => ({
      close: async () => {
        throw broken
      },
    }))
    await lifetime.open(async () => domain(log, "b"))
    const failure = await lifetime.close().then(
      () => undefined,
      (error: unknown) => error,
    )
    expect(failure).toBeInstanceOf(AggregateError)
    expect((failure as AggregateError).errors).toEqual([broken])
    expect(log).toEqual(["close b", "closed b"])
  })

  it("does not wait for a lock operation that never settles", async () => {
    const lifetime = createStorageLifetime()
    const log: string[] = []
    await lifetime.open(async () => domain(log, "a"))
    void lifetime.lock().run(() => new Promise<void>(() => {}))
    await settle()
    await lifetime.close()
    expect(log).toEqual(["close a", "closed a"])
  })

  it("keeps the real failures of several writes and drops the ones refused at unload", async () => {
    const broken = new Error("disk full")
    const results = await Promise.allSettled([
      Promise.resolve(),
      Promise.reject(new StorageClosedError()),
      Promise.reject(broken),
    ])
    expect(unexpectedFailures(results)).toEqual([broken])
  })

  it("closes once and gives every caller the same promise", async () => {
    const lifetime = createStorageLifetime()
    const log: string[] = []
    await lifetime.open(async () => domain(log, "a"))
    const first = lifetime.close()
    expect(lifetime.close()).toBe(first)
    await first
    await lifetime.close()
    expect(log).toEqual(["close a", "closed a"])
  })
})
