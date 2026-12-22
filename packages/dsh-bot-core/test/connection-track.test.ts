import { describe, expect, it } from "vitest"
import {
  type ConnectionTrack,
  lostFor,
  RESTORED_SHOWN_MS,
  STEADY,
  trackConnection,
} from "../src/client/shell/connection-track"

describe("trackConnection", () => {
  it("starts counting when the connection is lost", () => {
    expect(trackConnection(STEADY, "reconnecting", 100)).toEqual({
      kind: "lost",
      notice: "reconnecting",
      since: 100,
    })
  })

  it("keeps the first moment while the loss goes on, even if its kind changes", () => {
    const lost: ConnectionTrack = { kind: "lost", notice: "reconnecting", since: 100 }
    expect(trackConnection(lost, "reconnecting", 900)).toBe(lost)
    expect(trackConnection(lost, "unavailable", 900)).toEqual({
      kind: "lost",
      notice: "unavailable",
      since: 100,
    })
  })

  it("says restored for a short time and then goes quiet", () => {
    const lost: ConnectionTrack = { kind: "lost", notice: "reconnecting", since: 100 }
    const restored = trackConnection(lost, undefined, 5000)
    expect(restored).toEqual({ kind: "restored", at: 5000 })
    expect(trackConnection(restored, undefined, 5000 + RESTORED_SHOWN_MS - 1)).toBe(restored)
    expect(trackConnection(restored, undefined, 5000 + RESTORED_SHOWN_MS)).toBe(STEADY)
  })

  it("starts over when the connection drops again while it says restored", () => {
    const restored: ConnectionTrack = { kind: "restored", at: 5000 }
    expect(trackConnection(restored, "reconnecting", 6000)).toEqual({
      kind: "lost",
      notice: "reconnecting",
      since: 6000,
    })
  })

  it("stays quiet while nothing was lost", () => {
    expect(trackConnection(STEADY, undefined, 1)).toBe(STEADY)
  })

  it("measures how long the connection has been lost", () => {
    const lost = { kind: "lost", notice: "reconnecting", since: 1000 } as const
    expect(lostFor(lost, 13_000)).toBe(12_000)
    expect(lostFor(lost, 500)).toBe(0)
  })
})
