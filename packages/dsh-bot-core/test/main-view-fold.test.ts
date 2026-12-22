import { describe, expect, it } from "vitest"
import { messageHeader } from "../src/host/channels/header"
import { NOTICE_KIND_OF_SOURCE, pendingOf, timelineOf } from "../src/host/main-view/timeline"
import { MAIN_NOTICE_KINDS } from "../src/shared/main-view"
import { ANSWER, logBuilder, message } from "./support/main-view"

const shown = (items: readonly { readonly kind: string }[]) => items.map((item) => item.kind)

const read = (log: ReturnType<typeof logBuilder>) => timelineOf("s", log.log())

describe("notice items", () => {
  it("shows a notice as its kind and structured detail, not as the text the bot read or its summary", () => {
    const log = logBuilder()
    log.turnStart(1)
    log.notice("n1", "bot-schedule", 'Schedule "Morning report": run', "A schedule ran.", {
      kind: "schedule",
      name: "Morning report",
      stage: "run",
    })
    log.assistant("a1", [{ type: "text", text: "Here it is." }])
    log.turnEnd(1)
    const items = read(log).items
    expect(items[0]).toEqual({
      kind: "notice",
      id: "n1",
      sessionId: "s",
      seq: 2,
      at: 1002,
      notice: "schedule",
      detail: { kind: "schedule", name: "Morning report", stage: "run" },
    })
    expect(shown(items)).toEqual(["notice", "reply"])
  })

  it("keeps the greeting and the maintenance turn's notice out", () => {
    const log = logBuilder()
    log.turnStart(1)
    log.notice("n1", "bot", "Main session started")
    log.notice("n2", "bot-main", "Memory flush")
    log.notice("n3", "model-selection", "a → b")
    log.assistant("a1", [{ type: "text", text: "hi" }])
    log.turnEnd(1)
    expect(shown(read(log).items)).toEqual(["reply"])
  })

  it("shows every kind of notice the contract names", () => {
    expect([...new Set(NOTICE_KIND_OF_SOURCE.values())].sort()).toEqual(
      [...MAIN_NOTICE_KINDS].sort(),
    )
  })

  it("maps the sources of the bot's peers onto one kind", () => {
    expect(NOTICE_KIND_OF_SOURCE.get("bot-peer")).toBe("peer")
    expect(NOTICE_KIND_OF_SOURCE.get("bot-peer-status")).toBe("peer")
    expect(NOTICE_KIND_OF_SOURCE.get("bot-peer-session")).toBe("peer")
    expect(NOTICE_KIND_OF_SOURCE.get("bot-connector-event")).toBe("connector-event")
    expect(NOTICE_KIND_OF_SOURCE.get("bot-skills")).toBe("skills")
    expect(NOTICE_KIND_OF_SOURCE.get("bot-notes")).toBe("notes")
  })

  it("shows a notice in a maintenance turn and after a silent stay_silent", () => {
    const log = logBuilder()
    log.turnStart(1)
    log.user("m", [{ type: "text", text: "write your notes" }], { kind: "bot-main" })
    log.notice("n1", "bot-heartbeat", "A heartbeat")
    log.assistant("a1", [{ type: "text", text: "noted" }])
    log.turnEnd(1)
    log.turnStart(2)
    log.user("u", [{ type: "text", text: "go" }])
    log.assistant("b1", [{ type: "tool-call", id: "s1", name: "stay_silent", arguments: "{}" }])
    log.result("s1")
    log.notice("n2", "bot-file", "A file arrived")
    log.assistant("b2", [{ type: "text", text: "hidden" }])
    log.turnEnd(2)
    expect(shown(read(log).items)).toEqual(["notice", "person", "notice"])
  })

  it("shows a notice that carries no detail by its kind alone, never by its summary", () => {
    const log = logBuilder()
    log.turnStart(1)
    log.notice("n", "bot-skills", "Skill review: 3 changes")
    log.turnEnd(1)
    expect(read(log).items).toEqual([
      { kind: "notice", id: "n", sessionId: "s", seq: 2, at: 1002, notice: "skills" },
    ])
  })

  it("drops a detail that does not match the contract", () => {
    const log = logBuilder()
    log.turnStart(1)
    log.notice("n", "bot-schedule", "Schedule", "x", {
      kind: "schedule",
      name: "A",
      stage: "bogus",
    })
    log.turnEnd(1)
    expect(read(log).items).toEqual([
      { kind: "notice", id: "n", sessionId: "s", seq: 2, at: 1002, notice: "schedule" },
    ])
  })
})

const QUESTION_ARGS = {
  questions: [
    {
      id: "when",
      header: "Timing",
      question: "When should I start?",
      options: [{ label: "Now", description: "right away" }, { label: "Later" }],
    },
    { id: "what", question: "What should I bring?", multi_select: true },
  ],
}

const ANSWERS = [
  { id: "when", selected: ["Now"] },
  { id: "what", selected: ["A", "B"], custom: "and C" },
]

describe("question and answer items", () => {
  it("turns a question tool call into prompts and its result into the answers", () => {
    const log = logBuilder()
    log.turnStart(1)
    log.user("u", [{ type: "text", text: "plan it" }])
    log.call("c1", "ask_user_question", QUESTION_ARGS)
    log.result("c1", { content: ANSWER(ANSWERS) })
    log.turnEnd(1)
    const items = read(log).items
    expect(items[1]).toEqual({
      kind: "question",
      id: "s#question-c1",
      sessionId: "s",
      seq: 3,
      at: 1003,
      callId: "c1",
      questions: [
        {
          id: "when",
          header: "Timing",
          question: "When should I start?",
          options: [{ label: "Now", description: "right away" }, { label: "Later" }],
          multiSelect: false,
        },
        {
          id: "what",
          question: "What should I bring?",
          options: [],
          multiSelect: true,
        },
      ],
    })
    expect(items[2]).toEqual({
      kind: "answer",
      id: "s#answer-c1",
      sessionId: "s",
      seq: 4,
      at: 1004,
      callId: "c1",
      outcome: {
        kind: "answered",
        answers: [
          { id: "when", selected: ["Now"] },
          { id: "what", selected: ["A", "B"], custom: "and C" },
        ],
      },
    })
  })

  it("keeps the result's words when the question could not be answered", () => {
    const log = logBuilder()
    log.turnStart(1)
    log.user("u", [{ type: "text", text: "plan it" }])
    log.call("c1", "ask_user_question", QUESTION_ARGS)
    log.result("c1", {
      isError: true,
      content: [{ type: "text", text: "The user cancelled ask_user_question" }],
    })
    log.turnEnd(1)
    expect(read(log).items[2]).toMatchObject({
      kind: "answer",
      outcome: { kind: "unanswered", message: "The user cancelled ask_user_question" },
    })
  })

  it("does not blame a result of another tool for an answer", () => {
    const log = logBuilder()
    log.turnStart(1)
    log.call("c1", "bash", { command: "ls" })
    log.result("c1", { content: ANSWER(ANSWERS) })
    log.turnEnd(1)
    expect(shown(read(log).items)).toEqual([])
  })

  it("leaves out a question whose arguments are not questions", () => {
    const log = logBuilder()
    log.turnStart(1)
    log.call("c1", "ask_user_question", "not json")
    log.call("c2", "ask_user_question", { questions: [{ id: 3 }] })
    log.turnEnd(1)
    expect(shown(read(log).items)).toEqual([])
  })

  it("hides the question of a maintenance turn or of a silenced turn but shows the answer", () => {
    const log = logBuilder()
    log.turnStart(1)
    log.user("m", [{ type: "text", text: "notes" }], { kind: "bot-main" })
    log.call("c1", "ask_user_question", QUESTION_ARGS)
    log.result("c1", { content: ANSWER(ANSWERS) })
    log.turnEnd(1)
    expect(shown(read(log).items)).toEqual(["answer"])

    const silent = logBuilder()
    silent.turnStart(1)
    silent.user("u", [{ type: "text", text: "go" }])
    silent.assistant("a1", [{ type: "tool-call", id: "s1", name: "stay_silent", arguments: "{}" }])
    silent.result("s1")
    silent.call("c2", "ask_user_question", QUESTION_ARGS)
    silent.result("c2", { content: ANSWER(ANSWERS) })
    silent.turnEnd(1)
    expect(shown(read(silent).items)).toEqual(["person", "answer"])
  })
})

describe("approval items", () => {
  it("marks the place of a result that waits for an approval", () => {
    const log = logBuilder()
    log.turnStart(1)
    log.user("u", [{ type: "text", text: "send it" }])
    log.call("c1", "mail_send", {})
    log.result("c1", { meta: { actionId: "action-1" } })
    log.turnEnd(1)
    expect(read(log).items[1]).toEqual({
      kind: "approval",
      id: "s#approval-c1",
      sessionId: "s",
      seq: 4,
      at: 1004,
      actionId: "action-1",
    })
  })

  it("leaves out the approvals of a maintenance turn or of a silenced turn", () => {
    const log = logBuilder()
    log.turnStart(1)
    log.user("m", [{ type: "text", text: "notes" }], { kind: "bot-main" })
    log.result("c1", { meta: { actionId: "action-1" } })
    log.turnEnd(1)
    expect(shown(read(log).items)).toEqual([])

    const silent = logBuilder()
    silent.turnStart(1)
    silent.user("u", [{ type: "text", text: "go" }])
    silent.assistant("a1", [{ type: "tool-call", id: "s1", name: "stay_silent", arguments: "{}" }])
    silent.result("s1")
    silent.result("c1", { meta: { actionId: "action-1" } })
    silent.turnEnd(1)
    expect(shown(read(silent).items)).toEqual(["person"])
  })

  it("leaves out a result that carries no action", () => {
    const log = logBuilder()
    log.turnStart(1)
    log.user("u", [{ type: "text", text: "go" }])
    log.result("c1", { meta: { other: "x" } })
    log.turnEnd(1)
    expect(shown(read(log).items)).toEqual(["person"])
  })
})

describe("activity items", () => {
  it("counts the turn's tool calls and its time", () => {
    const log = logBuilder()
    log.turnStart(1)
    log.user("u", [{ type: "text", text: "go" }])
    log.call("c1", "bash", { command: "ls" })
    log.result("c1")
    log.call("c2", "stay_silent", {})
    log.result("c2", { isError: true })
    log.assistant("a1", [{ type: "text", text: "done" }])
    log.turnEnd(1)
    const items = read(log).items
    expect(items.at(-1)).toEqual({
      kind: "activity",
      id: "s#activity-1",
      sessionId: "s",
      seq: 8,
      at: 1008,
      turn: 1,
      startedAt: 1001,
      endedAt: 1008,
      waitingMs: 0,
      toolCalls: 2,
    })
  })

  it("leaves the time spent waiting for a question answer out of the work time", () => {
    const log = logBuilder()
    log.turnStart(1)
    log.user("u", [{ type: "text", text: "go" }])
    log.call("q1", "ask_user_question", {
      questions: [{ id: "when", question: "When?" }],
    })
    const answered = log.result("q1", {
      content: ANSWER([{ id: "when", selected: ["Now"] }]),
    })
    const ended = log.turnEnd(1)
    ;(answered as { time: number }).time = 61_004
    ;(ended as { time: number }).time = 61_005
    const items = read(log).items
    expect(items.at(-1)).toMatchObject({
      kind: "activity",
      startedAt: 1001,
      endedAt: 61_005,
      waitingMs: 60_001,
    })
  })

  it("shows no activity for a turn without tools, a maintenance turn or a silenced turn", () => {
    const none = logBuilder()
    none.turnStart(1)
    none.user("u", [{ type: "text", text: "hi" }])
    none.assistant("a1", [{ type: "text", text: "hello" }])
    none.turnEnd(1)
    expect(shown(read(none).items)).toEqual(["person", "reply"])

    const maintenance = logBuilder()
    maintenance.turnStart(1)
    maintenance.user("m", [{ type: "text", text: "notes" }], { kind: "bot-main" })
    maintenance.call("c1", "bash", { command: "ls" })
    maintenance.result("c1")
    maintenance.turnEnd(1)
    expect(shown(read(maintenance).items)).toEqual([])

    const silent = logBuilder()
    silent.turnStart(1)
    silent.user("u", [{ type: "text", text: "go" }])
    silent.call("c1", "bash", { command: "ls" })
    silent.result("c1")
    silent.assistant("a1", [{ type: "tool-call", id: "s1", name: "stay_silent", arguments: "{}" }])
    silent.result("s1")
    silent.turnEnd(1)
    expect(shown(read(silent).items)).toEqual(["person"])
  })

  it("shows the activity of a turn the user interrupted", () => {
    const log = logBuilder()
    log.turnStart(1)
    log.user("u", [{ type: "text", text: "go" }])
    log.call("c1", "bash", { command: "ls" })
    log.result("c1")
    log.assistant("a1", [
      { type: "text", text: "kept" },
      { type: "tool-call", id: "s1", name: "stay_silent", arguments: "{}" },
    ])
    log.turnEnd(1, { kind: "interrupted" })
    expect(shown(read(log).items)).toEqual(["person", "activity"])
  })
})

const ALICE = { id: "1", displayName: "Alice", handle: "alice", bot: false }

describe("pending messages", () => {
  it("keeps the inbox of a steer and a queued message as the author wrote it", () => {
    const log = logBuilder()
    log.splice("next-turn", 0, 0, [message("q1", "later please")])
    log.splice("next-step", 0, 0, [message("s1", "stop that")])
    const fold = read(log).fold
    expect(pendingOf(fold)).toEqual([
      {
        id: "s1",
        sessionId: "s",
        at: 1002,
        mode: "steer",
        author: { kind: "web" },
        text: "stop that",
        images: [],
        files: [],
      },
      {
        id: "q1",
        sessionId: "s",
        at: 1001,
        mode: "queue",
        author: { kind: "web" },
        text: "later please",
        images: [],
        files: [],
      },
    ])
  })

  it("reads a channel message of the inbox like the message the bot will read", () => {
    const header = messageHeader({
      channel: "Discord",
      place: { kind: "direct" },
      sender: ALICE,
      owner: true,
    })
    const log = logBuilder()
    log.splice("next-step", 0, 0, [message("s1", `${header}\nhello`)])
    expect(pendingOf(read(log).fold)[0]).toMatchObject({
      author: { kind: "channel", channel: "Discord", place: "DM", name: "Alice", handle: "alice" },
      text: "hello",
    })
  })

  it("leaves out what the inbox holds for the bot only", () => {
    const log = logBuilder()
    log.splice("next-turn", 0, 0, [
      message("b1", "notice", { kind: "bot-schedule", form: "notice" }),
      message("u1", "mine"),
    ])
    expect(pendingOf(read(log).fold).map((item) => item.id)).toEqual(["u1"])
  })

  it("drops a pending message the splice removes and one the bot reads", () => {
    const log = logBuilder()
    log.splice("next-step", 0, 0, [message("s1", "one"), message("s2", "two")])
    log.splice("next-step", 0, 1, [])
    expect(pendingOf(read(log).fold).map((item) => item.id)).toEqual(["s2"])
    log.turnStart(1)
    log.user("s2", [{ type: "text", text: "two" }])
    expect(pendingOf(read(log).fold)).toEqual([])
  })

  it("moves a message the bot stops to the later list", () => {
    const log = logBuilder()
    log.splice("next-step", 0, 0, [message("s1", "one")])
    log.splice("next-step", 0, 1, [])
    log.splice("next-turn", 0, 0, [message("s1", "one")])
    expect(pendingOf(read(log).fold)).toEqual([
      expect.objectContaining({ id: "s1", mode: "queue" }),
    ])
  })

  it("keeps the images and files of a pending message", () => {
    const log = logBuilder()
    log.splice("next-turn", 0, 0, [
      {
        id: "q1",
        role: "user",
        source: { kind: "user" },
        content: [
          { type: "text", text: "look" },
          {
            type: "image",
            attachment: {
              attachmentId: "i1",
              mediaType: "image/png",
              bytes: 4,
              width: 2,
              height: 2,
            },
          },
          { type: "file", attachment: { name: "a.txt", bytes: 10 } },
        ],
      },
    ])
    expect(pendingOf(read(log).fold)[0]).toMatchObject({
      images: [{ attachmentId: "i1" }],
      files: [{ name: "a.txt", size: "10 B" }],
    })
  })

  it("ignores a splice that does not fit the list", () => {
    const log = logBuilder()
    log.splice("next-step", 3, 0, [message("s1", "one")])
    log.splice("next-step", 0, 1, [])
    expect(pendingOf(read(log).fold)).toEqual([])
  })
})
