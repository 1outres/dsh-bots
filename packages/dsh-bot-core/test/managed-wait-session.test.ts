import { describe, expect, it } from "vitest"
import type {
  SessionReference,
  SessionRetainOptions,
  SessionTarget,
  SubagentAddress,
} from "../src/client/dsh/session"
import {
  holdManagedWaitSession,
  MANAGED_WAIT_SOURCE,
  type ManagedWaitSessionFace,
} from "../src/client/managed-waits/session"

const address: SubagentAddress = {
  parentSessionId: "root",
  childSessionId: "child",
  mode: "continuable",
}

function fakeSessions() {
  const retained: { target: SessionTarget; options: SessionRetainOptions }[] = []
  let live = 0
  const reference: SessionReference = {
    sessionId: "child",
    release() {
      live -= 1
    },
  }
  const sessions: ManagedWaitSessionFace = {
    retain(target, options) {
      retained.push({ target, options })
      live += 1
      return reference
    },
    subagentAddress: (id) => (id === "child" ? address : undefined),
  }
  return { sessions, retained, live: () => live }
}

describe("holdManagedWaitSession", () => {
  it("retains the subagent address while drawn and releases it exactly once", () => {
    const { sessions, retained, live } = fakeSessions()
    const hold = holdManagedWaitSession(sessions, "child")
    expect(retained).toEqual([
      {
        target: address,
        options: { source: MANAGED_WAIT_SOURCE, facets: { conversation: true } },
      },
    ])
    expect(hold.reference.sessionId).toBe("child")
    expect(live()).toBe(1)
    hold.release()
    expect(live()).toBe(0)
    hold.release()
    expect(live()).toBe(0)
  })

  it("retains a root session by its id", () => {
    const { sessions, retained } = fakeSessions()
    const hold = holdManagedWaitSession(sessions, "root")
    expect(retained[0]?.target).toBe("root")
    hold.release()
  })
})
