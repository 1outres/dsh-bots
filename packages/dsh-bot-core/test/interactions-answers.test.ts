import { describe, expect, it } from "vitest"
import { createAnsweredQuestions, KEPT_ANSWERS } from "../src/host/interactions/answered"
import { createInteractionBoard, type InteractionPlace } from "../src/host/interactions/board"
import { createQuestionCalls } from "../src/host/interactions/calls"
import type {
  BotInteraction,
  BotInteractionAnswer,
  BotQuestionInteraction,
} from "../src/shared/interactions"
import { memoryTable } from "./support/skills-fs"
import { writeQueue } from "./support/storage"

const PLACE: InteractionPlace = { botId: "a", sessionId: "main-a", main: true }

const QUESTION: Omit<BotQuestionInteraction, "id"> = {
  kind: "question",
  questions: [
    { id: "when", question: "When?", options: [{ label: "Now" }], multiSelect: false },
    { id: "what", question: "What?", options: [], multiSelect: true },
  ],
}

const ANSWER: BotInteractionAnswer = {
  kind: "question",
  answers: [
    { id: "when", selected: ["Now"] },
    { id: "what", selected: [] },
  ],
}

describe("the interaction board's answers", () => {
  it("tells who answered a question at the place it was asked", async () => {
    const taken: { place: InteractionPlace; interaction: BotInteraction; by: unknown }[] = []
    const board = createInteractionBoard({
      newId: () => "i1",
      publish: () => {},
      opened: () => {},
      answered: (place, interaction, by) => taken.push({ place, interaction, by }),
    })
    const entry = board.open(PLACE, (id) => ({ ...QUESTION, id }), {
      async answer() {
        return { accepted: true }
      },
    })
    expect(
      await board.answer({ kind: "main", botId: "a" }, entry.id, ANSWER, {
        via: "channel",
        channelId: "discord",
      }),
    ).toEqual({ accepted: true })
    expect(taken).toHaveLength(1)
    const answered = taken[0] as {
      place: InteractionPlace
      interaction: BotInteraction
      by: unknown
    }
    expect(answered.place).toEqual(PLACE)
    expect(answered.by).toEqual({ via: "channel", channelId: "discord" })
    expect(answered.interaction).toMatchObject({ kind: "question" })
    expect(
      answered.interaction.kind === "question" &&
        answered.interaction.questions.map((question) => question.id),
    ).toEqual(["when", "what"])
  })

  it("tells nothing when the answer is refused", async () => {
    const taken: unknown[] = []
    const board = createInteractionBoard({
      newId: () => "i1",
      publish: () => {},
      opened: () => {},
      answered: (...args) => taken.push(args),
    })
    const entry = board.open(PLACE, (id) => ({ ...QUESTION, id }), {
      async answer() {
        return { accepted: false, reason: "failed", message: "no" }
      },
    })
    expect(
      await board.answer({ kind: "main", botId: "a" }, entry.id, ANSWER, { via: "web" }),
    ).toMatchObject({ accepted: false })
    expect(taken).toEqual([])
  })
})

const call = (callId: string, questions: readonly string[]) => ({
  type: "tool/call",
  data: {
    callId,
    name: "ask_user_question",
    arguments: JSON.stringify({ questions: questions.map((id) => ({ id, question: id })) }),
  },
})

describe("the calls of the bot's questions", () => {
  it("finds the call of an open question by its questions", () => {
    const calls = createQuestionCalls()
    calls.follow("s", call("c1", ["when", "what"]))
    expect(calls.callIdOf("s", ["when", "what"])).toBe("c1")
    expect(calls.callIdOf("s", ["when"])).toBeUndefined()
    expect(calls.callIdOf("other", ["when", "what"])).toBeUndefined()
  })

  it("keeps other tools and unreadable arguments out", () => {
    const calls = createQuestionCalls()
    calls.follow("s", { type: "tool/call", data: { callId: "b", name: "bash", arguments: "{}" } })
    calls.follow("s", {
      type: "tool/call",
      data: { callId: "c", name: "ask_user_question", arguments: "not json" },
    })
    expect(calls.callIdOf("s", [])).toBeUndefined()
    calls.follow("s", call("c1", ["when"]))
    expect(calls.callIdOf("s", ["when"])).toBe("c1")
  })

  it("forgets a call when its result arrives or its turn ends", () => {
    const calls = createQuestionCalls()
    calls.follow("s", call("c1", ["when"]))
    calls.follow("s", { type: "tool/result", data: { message: { toolCallId: "c1" } } })
    expect(calls.callIdOf("s", ["when"])).toBeUndefined()

    calls.follow("s", call("c2", ["when"]))
    calls.follow("s", { type: "turn/end", data: { turn: 1 } })
    expect(calls.callIdOf("s", ["when"])).toBeUndefined()
  })

  it("answers nothing when two open calls ask the same questions", () => {
    const calls = createQuestionCalls()
    calls.follow("s", call("c1", ["when"]))
    calls.follow("s", call("c2", ["when"]))
    expect(calls.callIdOf("s", ["when"])).toBeUndefined()
  })

  it("takes the newest call when the same call is logged twice", () => {
    const calls = createQuestionCalls()
    calls.follow("s", call("c1", ["when"]))
    calls.follow("s", call("c1", ["when", "what"]))
    expect(calls.callIdOf("s", ["when"])).toBeUndefined()
    expect(calls.callIdOf("s", ["when", "what"])).toBe("c1")
  })
})

describe("the record of who answered", () => {
  function setup() {
    const answers = memoryTable<{ records: unknown[] }>()
    const store = createAnsweredQuestions({
      queue: writeQueue(),
      storedAnswers: answers as never,
      now: () => 100,
    })
    return { answers, store }
  }

  it("keeps the person who answered by the call of the question", async () => {
    const { store } = setup()
    await store.record("a", { sessionId: "s", callId: "c1", via: "web" })
    await store.record("a", {
      sessionId: "s",
      callId: "c2",
      via: "channel",
      channelId: "discord",
    })
    expect(store.find("s", "c1")).toEqual({ sessionId: "s", callId: "c1", via: "web", at: 100 })
    expect(store.find("s", "c2")).toEqual({
      sessionId: "s",
      callId: "c2",
      via: "channel",
      channelId: "discord",
      at: 100,
    })
    expect(store.find("s", "c3")).toBeUndefined()
  })

  it("keeps one record for one answer", async () => {
    const { store } = setup()
    await store.record("a", { sessionId: "s", callId: "c1", via: "web" })
    await store.record("a", { sessionId: "s", callId: "c1", via: "main" })
    const records = (await Promise.resolve(store.find("s", "c1"))) as { via: string }
    expect(records.via).toBe("main")
  })

  it("keeps the last answers of a bot only", async () => {
    const { store } = setup()
    for (let index = 0; index < KEPT_ANSWERS + 5; index += 1) {
      await store.record("a", { sessionId: "s", callId: `c${index}`, via: "web" })
    }
    expect(store.find("s", "c0")).toBeUndefined()
    expect(store.find("s", `c${KEPT_ANSWERS + 4}`)).toBeDefined()
  })

  it("tells a listener when an answer is recorded", async () => {
    const { store } = setup()
    const seen: string[] = []
    const off = store.subscribe((answer) => seen.push(answer.callId))
    await store.record("a", { sessionId: "s", callId: "c1", via: "web" })
    off()
    await store.record("a", { sessionId: "s", callId: "c2", via: "web" })
    expect(seen).toEqual(["c1"])
  })

  it("forgets the answers of bots that are gone", async () => {
    const { store, answers } = setup()
    await store.record("a", { sessionId: "s", callId: "c1", via: "web" })
    await store.record("b", { sessionId: "t", callId: "c2", via: "web" })
    await store.purge((botId) => botId === "a")
    expect(store.find("s", "c1")).toBeDefined()
    expect(store.find("t", "c2")).toBeUndefined()
    expect([...answers.rows.keys()]).toEqual(["a"])
  })
})
