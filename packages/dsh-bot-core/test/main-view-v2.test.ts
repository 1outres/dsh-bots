import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { en } from "../src/client/i18n"
import {
  answerAuthorLine,
  answerLines,
  answerText,
  questionsByCall,
} from "../src/client/main-view/answers"
import { MainTimeline } from "../src/client/main-view/MainTimeline"
import type { TimelineFeed } from "../src/client/main-view/model"
import { timelineRows } from "../src/client/main-view/rows"
import { applyFrame, LOADING_TIMELINE } from "../src/client/main-view/state"
import { UnreadLine } from "../src/client/main-view/UnreadLine"
import { MAIN_VIEW_CSS } from "../src/client/styles-main-view"
import type { ConnectorActionView } from "../src/shared/connectors"
import type { MainPendingMessage, MainRunningTurn, MainTimelineItem } from "../src/shared/main-view"
import { t, translateWith, value } from "./support/client"
import { type FakeTurnChat, fakeChat, timelineProps } from "./support/main-view"

const AT = Date.UTC(2026, 11, 10, 3, 4)
const base = { sessionId: "m", seq: 1, at: AT }

const question: MainTimelineItem = {
  ...base,
  kind: "question",
  id: "m#question-c1",
  callId: "c1",
  questions: [
    {
      id: "q1",
      header: "Food",
      question: "What do you eat?",
      options: [{ label: "Rice", description: "white" }, { label: "Bread" }],
      multiSelect: true,
    },
  ],
}

const answer = (outcome: MainTimelineItem extends infer _ ? unknown : never): MainTimelineItem =>
  ({ ...base, at: AT + 1000, kind: "answer", id: "a1", callId: "c1", outcome }) as MainTimelineItem

const action = (status: ConnectorActionView["status"]): ConnectorActionView => ({
  id: "act1",
  botId: "x",
  connector: { id: "gmail", name: "Gmail" },
  tool: "send",
  toolName: "gmail_send",
  args: {},
  preview: { title: "Send a mail to Bob", fields: [] },
  createdAt: AT,
  expiresAt: AT + 60_000,
  status,
})

const approval = (status: ConnectorActionView["status"]): MainTimelineItem => ({
  ...base,
  kind: "approval",
  id: "act1:r",
  action: action(status),
})

const pendingMessage = (mode: MainPendingMessage["mode"]): MainPendingMessage => ({
  id: "p1",
  sessionId: "m",
  at: AT,
  mode,
  author: { kind: "web" },
  text: "wait for me",
  images: [],
  files: [],
})

const RUNNING: MainRunningTurn = {
  sessionId: "m",
  turn: 1,
  startedAt: Date.now() - 72_000,
  silent: false,
}

function draw(
  items: MainTimelineItem[],
  extra: {
    running?: MainRunningTurn
    pending?: MainPendingMessage[]
    chat?: FakeTurnChat
    sessionId?: string
    reconnecting?: boolean
  } = {},
) {
  const state = applyFrame(LOADING_TIMELINE, {
    kind: "start",
    mainSessionId: "m",
    items,
    ...(extra.running === undefined ? {} : { running: extra.running }),
    pending: extra.pending ?? [],
  })
  const feed: TimelineFeed = {
    ...value(extra.reconnecting === true ? { ...state, reconnecting: true } : state),
    loadEarlier() {},
  }
  return renderToStaticMarkup(
    createElement(MainTimeline, {
      ...timelineProps({
        useChat: fakeChat(extra.chat),
        ...(extra.sessionId === undefined ? {} : { sessionId: extra.sessionId }),
      }),
      feed,
    }),
  )
}

describe("timelineRows of the second version", () => {
  const day = () => "d"

  it("puts questions, approvals and activity into the bot's group, and breaks it on a notice", () => {
    const rows = timelineRows(
      [
        { ...base, kind: "reply", id: "r", text: "x", interrupted: false, undelivered: [] },
        question,
        approval({ state: "pending" }),
        { ...base, kind: "notice", id: "n", notice: "heartbeat" },
        {
          ...base,
          kind: "activity",
          id: "t",
          turn: 1,
          startedAt: AT,
          endedAt: AT,
          waitingMs: 0,
          toolCalls: 2,
        },
      ],
      day,
    )
    expect(rows.map((row) => row.kind)).toEqual(["day", "bot", "notice", "bot"])
    expect(rows[1]).toMatchObject({
      entries: [{ kind: "reply" }, { kind: "question" }, { kind: "approval" }],
    })
  })

  it("appends a streaming reply to the bot's last group when it is near", () => {
    const rows = timelineRows(
      [{ ...base, kind: "reply", id: "r", text: "x", interrupted: false, undelivered: [] }],
      day,
      { kind: "streaming", id: "streaming", at: AT + 1000, text: "typing" },
    )
    expect(rows.filter((row) => row.kind === "bot")).toHaveLength(1)
  })

  it("keeps an answer as its own row", () => {
    const rows = timelineRows([question, answer({ kind: "unanswered", message: "x" })], day)
    expect(rows.map((row) => row.kind)).toEqual(["day", "bot", "answer"])
  })
})

describe("answerLines", () => {
  it("labels each part with its question's header and joins the choice and the free text", () => {
    const asked = questionsByCall([question]).get("c1")
    expect(answerLines([{ id: "q1", selected: ["Rice"], custom: "and tea" }], asked)).toEqual([
      { id: "q1", header: "Food", parts: ["Rice", "and tea"] },
    ])
    expect(answerLines([{ id: "q1", selected: ["Rice"] }], undefined)[0]?.header).toBeUndefined()
  })
})

describe("answerText", () => {
  it("says skipped for an answer with no choice and no text, with or without a header", () => {
    expect(answerText(t, { id: "q1", header: "Food", parts: [] })).toBe(
      "mainView.answer.line(Food,mainView.answer.skipped)",
    )
    expect(answerText(t, { id: "q1", header: undefined, parts: [] })).toBe(
      "mainView.answer.skipped",
    )
    expect(answerText(t, { id: "q1", header: "Food", parts: ["Rice", "tea"] })).toBe(
      "mainView.answer.line(Food,Rice" + "mainView.answer.join" + "tea)",
    )
  })
})

describe("answerAuthorLine", () => {
  it("names the Web UI, the channel that answered, or no one", () => {
    expect(answerAuthorLine(t, { kind: "web" })).toEqual({
      name: "mainView.you",
      route: "mainView.web",
    })
    expect(answerAuthorLine(t, { kind: "channel", channel: "Discord" })).toEqual({
      name: "Discord",
    })
    expect(answerAuthorLine(t, undefined)).toEqual({ name: "mainView.answer.label" })
  })
})

describe("MainTimeline of the second version", () => {
  it("draws a notice as a small centred line with its kind and a sentence of its detail", () => {
    const html = draw([
      {
        ...base,
        kind: "notice",
        id: "n",
        notice: "schedule",
        detail: { kind: "schedule", name: "Morning report", stage: "run" },
      },
    ])
    expect(html).toContain('data-notice="schedule"')
    expect(html).toContain("mainView.notice.schedule")
    expect(html).toContain("mainView.noticeText.schedule.run")
  })

  it("draws a notice without a detail as its kind alone", () => {
    const html = draw([{ ...base, kind: "notice", id: "n", notice: "skills" }])
    expect(html).toContain("mainView.notice.skills")
    expect(html).not.toContain("dshb-mv-notice-summary")
  })

  it("shows a waiting question as one line, then its card once answered", () => {
    const waiting = draw([question])
    expect(waiting).toContain("mainView.question.answerBelow")
    expect(waiting).not.toContain("What do you eat?")
    const html = draw([
      question,
      answer({ kind: "answered", answers: [{ id: "q1", selected: ["Rice"] }] }),
    ])
    expect(html).toContain("What do you eat?")
    expect(html).toContain('aria-disabled="true"')
    expect(html).toContain("mainView.question.multiple")
    expect(html).not.toContain("<input")
  })

  it("draws an answer as the person's bubble, or a small line when there was none", () => {
    const answered = draw([
      question,
      answer({
        kind: "answered",
        answers: [{ id: "q1", selected: ["Rice"] }],
        author: { kind: "web" },
      }),
    ])
    expect(answered).toContain("mainView.answer.line(Food,Rice)")
    expect(answered).toContain("mainView.you")
    expect(answered).toContain("mainView.web")
    const fromChannel = draw([
      question,
      answer({
        kind: "answered",
        answers: [{ id: "q1", selected: ["Rice"] }],
        author: { kind: "channel", channel: "Discord" },
      }),
    ])
    expect(fromChannel).toContain("Discord")
    expect(fromChannel).not.toContain("mainView.you")
    expect(fromChannel).not.toContain("mainView.web")
    const unknown = draw([
      answer({ kind: "answered", answers: [{ id: "q1", selected: ["Rice"] }] }),
    ])
    expect(unknown).toContain("mainView.answer.label")
    const none = draw([answer({ kind: "unanswered", message: "timed out" })])
    expect(none).toContain('data-outcome="unanswered"')
    expect(none).toContain("mainView.unanswered")
  })

  it("draws a pending approval with Reject and Approve, and a decided one with who decided", () => {
    const waiting = draw([approval({ state: "pending" })])
    expect(waiting).toContain("Send a mail to Bob")
    expect(waiting).toContain('data-dshb-action-decide="reject"')
    expect(waiting).toContain('data-dshb-action-decide="approve"')
    const done = draw([
      approval({
        state: "rejected",
        decision: { decision: "reject", origin: { kind: "web" }, at: AT },
      }),
    ])
    expect(done).not.toContain("data-dshb-action-decide")
    expect(done).toContain("mainView.approval.by.web.reject")
    const viaChannel = draw([
      approval({
        state: "rejected",
        decision: {
          decision: "reject",
          origin: { kind: "channel", channelId: "d", channelName: "Discord", person: "Alice" },
          at: AT,
        },
      }),
    ])
    expect(viaChannel).toContain("approvals.by.channel.reject")
  })

  it("draws the channels a reply did not reach under it", () => {
    const html = draw([
      {
        ...base,
        kind: "reply",
        id: "r",
        text: "hi",
        interrupted: false,
        undelivered: [{ channel: "Discord", message: "no permission", at: AT }],
      },
    ])
    expect(html).toContain("mainView.undelivered(Discord)")
    expect(html).toContain('title="no permission"')
  })

  it("draws a pending message faded, saying when it will be read", () => {
    const steer = draw([], { pending: [pendingMessage("steer")], running: RUNNING })
    expect(steer).toContain('data-dshb-main-view-pending="steer"')
    expect(steer).toContain("mainView.pending.steer")
    expect(steer).toContain("wait for me")
    expect(draw([], { pending: [pendingMessage("queue")], running: RUNNING })).toContain(
      "mainView.pending.queue",
    )
  })

  it("says a pending message is not read yet while the Main is idle, with a way to read or drop it", () => {
    const parked = draw([], { pending: [pendingMessage("steer")] })
    expect(parked).toContain("mainView.pending.parked")
    expect(parked).toContain("mainView.pending.readNow")
    expect(parked).toContain("mainView.pending.discard")
    expect(parked).not.toContain("mainView.pending.steer")
  })

  it("leaves the connection notice to the shell", () => {
    expect(draw([], { reconnecting: true })).not.toContain("mainView.reconnecting")
  })

  it("draws the progress row with the step and the elapsed time instead of dots", () => {
    const html = draw([], {
      running: RUNNING,
      chat: {
        steps: {
          1: [{ status: "running", turn: 1, step: 1, blocks: [{ kind: "text", text: "hello" }] }],
        },
      },
    })
    expect(html).toContain("data-dshb-main-view-progress")
    expect(html).toContain("mainView.doing.writing")
    expect(html).toContain("mainView.duration.minute(1)")
    expect(html).toContain('aria-expanded="false"')
    expect(html).not.toContain("dshb-mv-dots")
  })

  it("draws the streaming reply as the bot's reply, but not while the turn is silent", () => {
    const chat: FakeTurnChat = {
      steps: {
        1: [
          {
            status: "running",
            turn: 1,
            step: 1,
            blocks: [{ kind: "text", text: "**partial** words" }],
          },
        ],
      },
    }
    const html = draw([], { running: RUNNING, chat })
    expect(html).toContain("<strong>partial</strong>")
    expect(draw([], { running: { ...RUNNING, silent: true }, chat })).not.toContain("partial")
  })

  it("uses nothing of the chat for a turn of another Main", () => {
    const html = draw([], {
      running: { ...RUNNING, sessionId: "other" },
      chat: {
        steps: {
          1: [{ status: "running", turn: 1, step: 1, blocks: [{ kind: "text", text: "leak" }] }],
        },
      },
    })
    expect(html).toContain("mainView.doing.thinking")
    expect(html).not.toContain("leak")
    expect(html).not.toContain("aria-expanded")
  })

  const activity: MainTimelineItem = {
    ...base,
    kind: "activity",
    id: "t",
    turn: 4,
    startedAt: AT,
    endedAt: AT + 72_000,
    waitingMs: 0,
    toolCalls: 5,
  }

  it("keeps an activity line that opens only when the chat has the turn", () => {
    const closed = draw([activity])
    expect(closed).toContain("mainView.activity(5)".replace("(5)", ""))
    expect(closed).not.toContain("aria-expanded")
    const openable = draw([activity], {
      chat: {
        tools: {
          4: [
            {
              root: {
                kind: "tool-result",
                callId: "a",
                name: "bash",
                isError: false,
                call: null,
                content: [],
                subCalls: [],
              },
            },
          ],
        },
      },
    })
    expect(openable).toContain('aria-expanded="false"')
  })
})

describe("the unread line", () => {
  it("is a separator marked for the styles with its translation", () => {
    const html = renderToStaticMarkup(createElement(UnreadLine, { t: translateWith(en) }))
    expect(html).toContain('class="dshb-mv-unread"')
    expect(html).toContain('role="separator"')
    expect(html).toContain('data-dshb-main-view-unread=""')
    expect(html).toContain("New messages")
  })
})

describe("the second version's CSS", () => {
  it("styles every new block", () => {
    for (const name of [
      "dshb-mv-notice",
      "dshb-mv-question",
      "dshb-mv-approval",
      "dshb-mv-undelivered",
      "dshb-mv-progress",
      "dshb-mv-activity",
      "dshb-mv-io",
      "dshb-mv-pending-note",
    ]) {
      expect(MAIN_VIEW_CSS).toContain(`.${name}`)
    }
  })

  it("reads the translations it needs", () => {
    expect(t("mainView.notice.schedule")).toBe("mainView.notice.schedule")
  })
})
