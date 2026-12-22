import { describe, expect, it } from "vitest"
import { followSessionInteractions } from "../src/client/interactions/session"
import type { RemoteMount } from "../src/client/remote"
import { RemoteCallError } from "../src/client/remote-feed"
import type {
  BotInteractionAnswer,
  BotInteractionsSnapshot,
  BotQuestionInteraction,
} from "../src/shared/interactions"

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

function setup(options: { readonly answerConfirmMs?: number } = {}) {
  const requestIds: string[] = []
  let answer: (requestId: string) => Promise<unknown> = async () => ({
    ok: true,
    value: { accepted: true },
  })
  const snapshots: BotInteractionsSnapshot[] = []
  const wake: (() => void)[] = []
  const face = {
    watch: () => {
      let disposed = false
      let release: (() => void) | undefined
      const releaseWatcher = () => {
        release?.()
      }
      wake.push(releaseWatcher)
      return {
        dispose() {
          disposed = true
          release?.()
        },
        async *[Symbol.asyncIterator]() {
          while (!disposed) {
            const next = snapshots.shift()
            if (next !== undefined) {
              yield next
              continue
            }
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
      answerConfirmMs: options.answerConfirmMs ?? 5,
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
    push: (snapshot: BotInteractionsSnapshot) => {
      snapshots.push(snapshot)
      for (const release of wake) release()
    },
    answerWith: (work: (requestId: string) => Promise<unknown>) => {
      answer = work
    },
  }
}

const ANSWER: BotInteractionAnswer = {
  kind: "question",
  answers: [{ id: "q", selected: [] }],
}

const INTERACTION: BotQuestionInteraction = {
  id: "i1",
  kind: "question",
  questions: [{ id: "q", question: "Pick", options: [], multiSelect: false }],
}

const OPEN_SNAPSHOT: BotInteractionsSnapshot = {
  sessionId: "s1",
  open: [{ interaction: INTERACTION }],
  closed: [],
  channelNames: {},
}

const ANSWERED_SNAPSHOT: BotInteractionsSnapshot = {
  sessionId: "s1",
  open: [],
  closed: [
    {
      interaction: INTERACTION,
      resolution: { kind: "answered", by: { via: "web" }, answer: ANSWER },
    },
  ],
  channelNames: {},
}

describe("the Web answer client", () => {
  it("checks an unknown result and keeps one request id for the next try", async () => {
    const { model, requestIds, answerWith } = setup()
    await settle()
    const checking: number[] = []
    answerWith(async () => {
      throw new RemoteCallError(
        "gateway/internal",
        "client api: botInteractions/answer failed: Failed to fetch",
      )
    })
    expect(await model.answer("i1", ANSWER, () => checking.push(1))).toEqual({
      accepted: false,
      reason: "failed",
      message: "answer:unconfirmed",
    })
    expect(checking).toEqual([1])
    answerWith(async () => ({ ok: true, value: { accepted: true } }))
    expect(await model.answer("i1", ANSWER)).toEqual({ accepted: true })
    expect(requestIds).toHaveLength(2)
    expect(requestIds[0]).toBe(requestIds[1])
    model.dispose()
  })

  it("confirms an unknown answer when the interaction is answered before the check time", async () => {
    const { model, requestIds, answerWith, push } = setup({ answerConfirmMs: 100 })
    await settle()
    push(OPEN_SNAPSHOT)
    await settle()
    answerWith(async () => {
      throw new RemoteCallError(
        "gateway/internal",
        "client api: botInteractions/answer failed: Failed to fetch",
      )
    })
    const checking: number[] = []
    const pending = model.answer("i1", ANSWER, () => checking.push(1))
    await settle()
    expect(checking).toEqual([1])
    push(ANSWERED_SNAPSHOT)
    expect(await pending).toEqual({ accepted: true })
    expect(requestIds).toHaveLength(1)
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
