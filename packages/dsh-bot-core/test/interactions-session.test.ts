import { describe, expect, it } from "vitest"
import { followSessionInteractions } from "../src/client/interactions/session"
import type { RemoteMount } from "../src/client/remote"
import { RemoteCallError } from "../src/client/remote-feed"
import type { BotInteractionAnswer } from "../src/shared/interactions"

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

function setup() {
  const requestIds: string[] = []
  let answer: (requestId: string) => Promise<unknown> = async () => ({
    ok: true,
    value: { accepted: true },
  })
  const face = {
    watch: () => {
      let disposed = false
      let release: (() => void) | undefined
      return {
        dispose() {
          disposed = true
          release?.()
        },
        async *[Symbol.asyncIterator]() {
          while (!disposed) {
            await new Promise<void>((resolve) => {
              release = resolve
            })
          }
        },
      }
    },
    answer: async (
      _sessionId: string,
      _interactionId: string,
      _answer: BotInteractionAnswer,
      requestId: string,
    ) => {
      requestIds.push(requestId)
      return answer(requestId)
    },
    hold: async () => ({ ok: true, value: { accepted: true } }),
  }
  const generation = { getSnapshot: () => undefined, subscribe: () => () => {} }
  const model = followSessionInteractions(
    {
      mount: Promise.resolve({
        status: "mounted",
        remote: { botInteractions: face },
      }) as unknown as Promise<RemoteMount>,
      generation,
      now: Date.now,
      texts: {
        failure: (kind) => `failure:${kind}`,
        refusal: (reason) => `refusal:${reason}`,
        unconfirmed: () => "answer:unconfirmed",
      },
    },
    "s1",
  )
  return {
    model,
    requestIds,
    answerWith: (work: (requestId: string) => Promise<unknown>) => {
      answer = work
    },
  }
}

const ANSWER: BotInteractionAnswer = {
  kind: "question",
  answers: [{ id: "q", selected: [] }],
}

describe("the Web answer client", () => {
  it("keeps one request id while the result is unknown and tries the same answer again", async () => {
    const { model, requestIds, answerWith } = setup()
    await settle()
    answerWith(async () => {
      throw new RemoteCallError(
        "gateway/internal",
        "client api: botInteractions/answer failed: Failed to fetch",
      )
    })
    expect(await model.answer("i1", ANSWER)).toEqual({
      accepted: false,
      reason: "failed",
      message: "answer:unconfirmed",
    })
    answerWith(async () => ({ ok: true, value: { accepted: true } }))
    expect(await model.answer("i1", ANSWER)).toEqual({ accepted: true })
    expect(requestIds).toHaveLength(2)
    expect(requestIds[0]).toBe(requestIds[1])
    model.dispose()
  })

  it("writes a refusal from its reason, not from the Host's message", async () => {
    const { model, answerWith } = setup()
    await settle()
    answerWith(async () => ({
      ok: true,
      value: { accepted: false, reason: "not-open", message: "This is no longer waiting." },
    }))
    expect(await model.answer("i1", ANSWER)).toEqual({
      accepted: false,
      reason: "not-open",
      message: "refusal:not-open",
    })
    model.dispose()
  })
})
