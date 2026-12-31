import { describe, expect, it } from "vitest"
import {
  ACK_DELAY_MS,
  type AckCandidate,
  acknowledgeFailed,
  evaluateAck,
  INITIAL_ACK,
  observeManual,
  ownerSent,
} from "../src/client/reading/ack"
import type { MainTimelinePosition } from "../src/shared/main-view"

const position = (seq: number): MainTimelinePosition => ({ sessionId: "m", seq })
const order = [position(1), position(2), position(3)]
const candidate = (seq: number, revision = 0): AckCandidate => ({
  through: position(seq),
  revision,
})

const attended = { attended: true, order }

describe("the acknowledgement state", () => {
  it("suspends only after manual unread turns true while mounted", () => {
    const initial = observeManual(INITIAL_ACK, true)
    expect(initial.suspended).toBe(false)
    const off = observeManual(observeManual(initial, false), false)
    const on = observeManual(off, true)
    expect(on.suspended).toBe(true)
    expect(observeManual(on, false).suspended).toBe(true)
    expect(ownerSent(on).suspended).toBe(false)
  })

  it("waits 400 ms before sending and sends only once", () => {
    const first = evaluateAck(INITIAL_ACK, {
      ...attended,
      candidate: candidate(2),
      now: 1000,
    })
    expect(first.send).toBeUndefined()
    expect(first.waitMs).toBe(ACK_DELAY_MS)
    const early = evaluateAck(first.state, {
      ...attended,
      candidate: candidate(2),
      now: 1200,
    })
    expect(early.send).toBeUndefined()
    expect(early.waitMs).toBe(200)
    const ready = evaluateAck(early.state, {
      ...attended,
      candidate: candidate(2),
      now: 1400,
    })
    expect(ready.send).toEqual(candidate(2))
    const again = evaluateAck(ready.state, {
      ...attended,
      candidate: candidate(2),
      now: 2000,
    })
    expect(again.send).toBeUndefined()
    expect(again.waitMs).toBeUndefined()
    const older = evaluateAck(ready.state, {
      ...attended,
      candidate: candidate(1),
      now: 2000,
    })
    expect(older.send).toBeUndefined()
    const newer = evaluateAck(ready.state, {
      ...attended,
      candidate: candidate(3),
      now: 2000,
    })
    expect(newer.send).toBeUndefined()
    expect(newer.waitMs).toBe(ACK_DELAY_MS)
  })

  it("sends a position of a new revision", () => {
    const sent = evaluateAck(
      { ...INITIAL_ACK, sent: candidate(2, 0) },
      { ...attended, candidate: candidate(2, 1), now: 0 },
    )
    expect(sent.send).toBeUndefined()
    const later = evaluateAck(sent.state, {
      ...attended,
      candidate: candidate(2, 1),
      now: ACK_DELAY_MS,
    })
    expect(later.send).toEqual(candidate(2, 1))
  })

  it("sends again after a failure, and not while the reader is away", () => {
    const sent = evaluateAck(
      { ...INITIAL_ACK, held: { ...candidate(2), since: 0 } },
      { ...attended, candidate: candidate(2), now: ACK_DELAY_MS },
    )
    expect(sent.send).toEqual(candidate(2))
    const failed = acknowledgeFailed(sent.state, candidate(2))
    const retry = evaluateAck(failed, {
      ...attended,
      candidate: candidate(2),
      now: ACK_DELAY_MS,
    })
    expect(retry.send).toEqual(candidate(2))
    const away = evaluateAck(sent.state, {
      attended: false,
      order,
      candidate: candidate(2),
      now: ACK_DELAY_MS,
    })
    expect(away.send).toBeUndefined()
    expect(away.state.held).toBeUndefined()
  })

  it("does not send while suspended", () => {
    const state = { ...INITIAL_ACK, suspended: true }
    const result = evaluateAck(state, { ...attended, candidate: candidate(2), now: 0 })
    expect(result.send).toBeUndefined()
    expect(result.waitMs).toBeUndefined()
  })
})
