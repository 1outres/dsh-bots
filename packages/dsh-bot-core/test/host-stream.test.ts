import { describe, expect, it } from "vitest"
import { snapshotDigest, watchStream } from "../src/host/stream"

interface VersionedValue {
  readonly n: number
  readonly version?: string
}

function setup(cursor: string | undefined) {
  let value: VersionedValue = { n: 1 }
  const listeners = new Set<() => void>()
  const subscribe = (listener: () => void) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  }
  const stream = watchStream(() => value, subscribe, undefined, {
    cursor,
    versionOf: (current) => `v${current.n}`,
    withVersion: (current, version) => ({ ...current, version }),
  })[Symbol.asyncIterator]()
  return {
    stream,
    change(next: VersionedValue) {
      value = next
      for (const listener of [...listeners]) listener()
    },
  }
}

describe("watchStream with a snapshot cursor", () => {
  it("yields the first snapshot with its version when there is no cursor", async () => {
    const { stream } = setup(undefined)
    await expect(stream.next()).resolves.toEqual({ done: false, value: { n: 1, version: "v1" } })
    await stream.return?.()
  })

  it("does not send the snapshot the reader already has", async () => {
    const { stream, change } = setup("v1")
    let settled = false
    const pending = stream.next().then((result) => {
      settled = true
      return result
    })
    await Promise.resolve()
    change({ n: 1 })
    await Promise.resolve()
    expect(settled).toBe(false)
    change({ n: 2 })
    await expect(pending).resolves.toEqual({ done: false, value: { n: 2, version: "v2" } })
    await stream.return?.()
  })
})

describe("snapshotDigest", () => {
  it("gives the same text the same small tag and different text another one", () => {
    expect(snapshotDigest("the snapshot")).toBe(snapshotDigest("the snapshot"))
    expect(snapshotDigest("the snapshot")).not.toBe(snapshotDigest("another snapshot"))
  })
})
