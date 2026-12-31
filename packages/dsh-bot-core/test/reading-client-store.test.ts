import { describe, expect, it } from "vitest"
import { watchReading } from "../src/client/reading/store"
import type { BotCoreRemote, RemoteMount } from "../src/client/remote"
import type { BotReadingSnapshot } from "../src/shared/reading"
import { value } from "./support/client"

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

const snapshot: BotReadingSnapshot = {
  bots: {
    a: { state: "ready", revision: 0, manual: false, unread: 2, canMarkUnread: false },
  },
}

function queueStream() {
  const queue: (BotReadingSnapshot | Error)[] = []
  let wake: (() => void) | undefined
  return {
    push(item: BotReadingSnapshot | Error) {
      queue.push(item)
      wake?.()
    },
    handle: {
      async *[Symbol.asyncIterator]() {
        while (true) {
          const next = queue.shift()
          if (next instanceof Error) throw next
          if (next !== undefined) {
            yield next
            continue
          }
          await new Promise<void>((resolve) => {
            wake = resolve
          })
        }
      },
      dispose() {},
    },
  }
}

const mountOf = (remote: unknown): Promise<RemoteMount> =>
  Promise.resolve({ status: "mounted", remote: remote as BotCoreRemote })

const generation = () => value<object | undefined>({})

describe("the reading store", () => {
  it("fails when the Remote cannot be mounted or does not offer reading", async () => {
    const failedMount = watchReading(
      Promise.resolve({ status: "failed", error: "no" }),
      generation(),
    )
    await settle()
    expect(failedMount.getSnapshot()).toEqual({ status: "failed" })
    failedMount.dispose()
    const missing = watchReading(mountOf({}), generation())
    await settle()
    expect(missing.getSnapshot()).toEqual({ status: "failed" })
    missing.dispose()
  })

  it("follows the snapshot and keeps the last one when the stream is lost", async () => {
    const stream = queueStream()
    const store = watchReading(
      mountOf({ botReading: { watch: () => stream.handle } }),
      generation(),
    )
    stream.push(snapshot)
    await settle()
    await settle()
    expect(store.getSnapshot()).toEqual({ status: "ready", snapshot })
    stream.push(new Error("lost"))
    await settle()
    await settle()
    expect(store.getSnapshot()).toEqual({ status: "ready", snapshot })
    store.dispose()
  })

  it("fails when the stream ends before any snapshot", async () => {
    const stream = queueStream()
    const store = watchReading(
      mountOf({ botReading: { watch: () => stream.handle } }),
      generation(),
    )
    stream.push(new Error("lost"))
    await settle()
    await settle()
    expect(store.getSnapshot()).toEqual({ status: "failed" })
    store.dispose()
  })
})
