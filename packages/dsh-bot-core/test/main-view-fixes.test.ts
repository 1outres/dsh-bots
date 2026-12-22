import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { ProcessView } from "../src/client/main-view/ProcessView"
import { botBlocks } from "../src/client/main-view/rows"
import { MAIN_VIEW_CSS } from "../src/client/styles-main-view"
import type { MainBotReply, MainTurnActivity } from "../src/shared/main-view"
import { t } from "./support/client"
import { fakeChat } from "./support/main-view"

const base = { sessionId: "m", seq: 0, at: 0 }

const reply = (id: string): MainBotReply => ({
  ...base,
  kind: "reply",
  id,
  text: id,
  interrupted: false,
  undelivered: [],
})

const activity = (id: string): MainTurnActivity => ({
  ...base,
  kind: "activity",
  id,
  turn: 1,
  startedAt: 0,
  endedAt: 0,
  waitingMs: 0,
  toolCalls: 5,
})

describe("botBlocks", () => {
  it("joins the activity of a turn to the reply it follows", () => {
    expect(botBlocks([reply("r"), activity("a")])).toEqual([
      { kind: "reply", reply: reply("r"), activity: activity("a") },
    ])
  })

  it("keeps an activity without a reply before it as an entry of its own", () => {
    expect(botBlocks([activity("a"), reply("r")])).toEqual([
      { kind: "entry", entry: activity("a") },
      { kind: "reply", reply: reply("r") },
    ])
  })

  it("joins only the first activity to a reply", () => {
    expect(botBlocks([reply("r"), activity("a"), activity("b")])).toEqual([
      { kind: "reply", reply: reply("r"), activity: activity("a") },
      { kind: "entry", entry: activity("b") },
    ])
  })
})

describe("the heading of a reasoning row in an opened turn", () => {
  const draw = (status: "running" | "settled") =>
    renderToStaticMarkup(
      createElement(ProcessView, {
        t,
        turn: 1,
        useChat: fakeChat({
          steps: {
            1: [{ status, turn: 1, step: 1, blocks: [{ kind: "reasoning", text: "hmm" }] }],
          },
        }),
      }),
    )

  it("says thinking only while the step runs", () => {
    expect(draw("running")).toContain("mainView.process.thinking")
  })

  it("says what was thought once the step has settled", () => {
    const html = draw("settled")
    expect(html).toContain("mainView.process.thought")
    expect(html).not.toContain("mainView.process.thinking")
  })
})

describe("a process text in an opened turn", () => {
  it("shows a single newline as a line break", () => {
    const html = renderToStaticMarkup(
      createElement(ProcessView, {
        t,
        turn: 1,
        useChat: fakeChat({
          steps: {
            1: [
              {
                status: "settled",
                turn: 1,
                step: 1,
                blocks: [
                  { kind: "text", text: "a\nb" },
                  { kind: "tool-call", callId: "c1", name: "bash", argsRaw: "{}" },
                ],
              },
            ],
          },
          tools: {
            1: [
              {
                root: {
                  kind: "tool-result",
                  callId: "c1",
                  name: "bash",
                  isError: false,
                  call: null,
                  content: [],
                  subCalls: [],
                },
              },
            ],
          },
        }),
      }),
    )
    expect(html).toContain("<p>a<br/>b</p>")
  })
})

describe("the layout of the Main view", () => {
  it("keeps the notice lines clear of the button back to the bottom on a narrow screen", () => {
    expect(MAIN_VIEW_CSS).toMatch(
      /@media \(max-width: 640px\) \{[^@]*\.dshb-mv-notice \{ padding: 0 var\(--dshb-mv-tail-clearance\)/u,
    )
  })

  it("puts the copy action on the line of the activity it shares a reply with", () => {
    expect(MAIN_VIEW_CSS).toContain(".dshb-mv-activity-row { display: flex;")
  })
})

describe("the opened process of a turn", () => {
  const tool = (callId: string, isError = false) => ({
    root: {
      kind: "tool-result" as const,
      callId,
      name: "bash",
      isError,
      call: { name: "bash", argsRaw: '{"description":"command"}' },
      content: [],
      subCalls: [],
    },
  })

  it("keeps one tab stop among all the rows of the opened process", () => {
    const html = renderToStaticMarkup(
      createElement(ProcessView, {
        t,
        turn: 1,
        useChat: fakeChat({
          steps: {
            1: [
              {
                status: "settled",
                turn: 1,
                step: 1,
                blocks: [
                  { kind: "reasoning", text: "hmm" },
                  { kind: "tool-call", callId: "c1", name: "bash", argsRaw: "{}" },
                  { kind: "tool-call", callId: "c2", name: "bash", argsRaw: "{}" },
                ],
              },
            ],
          },
          tools: { 1: [tool("c1"), tool("c2")] },
        }),
      }),
    )
    expect(html.match(/tabindex="0"/gu)).toHaveLength(1)
    expect(html).toContain('tabindex="-1"')
  })

  it("shows repeated failures of one tool as their count", () => {
    const html = renderToStaticMarkup(
      createElement(ProcessView, {
        t,
        turn: 1,
        useChat: fakeChat({
          tools: { 1: [tool("c1", true), tool("c2", true), tool("c3", true)] },
        }),
      }),
    )
    expect(html).toContain("mainView.process.failedCount(3)")
  })
})
