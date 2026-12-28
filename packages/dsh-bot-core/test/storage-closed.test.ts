import { describe, expect, it } from "vitest"
import { createSpaceEvents } from "../src/host/spaces/events"
import { StorageClosedError } from "../src/host/storage/lifetime"
import type { SpaceRecord } from "../src/shared/spaces"

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

function timers() {
  const due: (() => void)[] = []
  return {
    later(_ms: number, work: () => void) {
      due.push(work)
      return () => {}
    },
    fire() {
      for (const work of due.splice(0)) work()
    },
  }
}

const space: SpaceRecord = {
  botId: "b1",
  slug: "demo",
  title: "Demo",
  description: "",
  pinned: false,
  visibility: "public",
  visitorWrites: false,
  source: { kind: "snapshot", revision: 1 },
  createdAt: 1,
  updatedAt: 1,
}

async function spaceWarnings(failure: Error) {
  const clock = timers()
  const warnings: string[] = []
  const events = createSpaceEvents({
    enqueue: async () => {
      throw failure
    },
    withdraw: async () => 0,
    pending: () => 0,
    newNonce: () => "n",
    later: clock.later,
    now: () => 0,
    warn: (message) => warnings.push(message),
  })
  expect(events.accept(space, "owner", "clicked", null)).toEqual({ accepted: true })
  clock.fire()
  await settle()
  return warnings
}

describe("writes that reach storage after it closed at unload", () => {
  it("do not warn when a Space's operations cannot be told, but other failures do", async () => {
    expect(await spaceWarnings(new StorageClosedError())).toEqual([])
    expect(await spaceWarnings(new Error("disk full"))).toEqual([
      'bot-core: could not tell bot "b1" of the operations on its Space "demo": disk full',
    ])
  })
})
