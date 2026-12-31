import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { MainTimeline } from "../src/client/main-view/MainTimeline"
import type { TimelineFeed } from "../src/client/main-view/model"
import { continuableTurnId } from "../src/client/main-view/rows"
import {
  applyFrame,
  LOADING_TIMELINE,
  streamLost,
  type TimelineState,
} from "../src/client/main-view/state"
import { turnFailureKey } from "../src/client/main-view/turn-failure"
import { MAIN_VIEW_CSS } from "../src/client/styles-main-view"
import type { MainRunningTurn, MainTimelineFrame, MainTimelineItem } from "../src/shared/main-view"
import type { BotReadingView } from "../src/shared/reading"
import { value } from "./support/client"
import { timelineProps } from "./support/main-view"

const AT = Date.UTC(2026, 11, 10, 3, 4)
const base = { sessionId: "m", seq: 1, at: AT }
const RUNNING: MainRunningTurn = {
  sessionId: "m",
  turn: 1,
  startedAt: Date.now() - 11_000,
  silent: false,
}

const feedOf = (state: TimelineState): TimelineFeed => ({ ...value(state), loadEarlier() {} })

const draw = (state: TimelineState) =>
  renderToStaticMarkup(createElement(MainTimeline, { ...timelineProps(), feed: feedOf(state) }))

const drawReading = (reading: BotReadingView, state: TimelineState) =>
  renderToStaticMarkup(
    createElement(MainTimeline, { ...timelineProps({ reading }), feed: feedOf(state) }),
  )

const started = (items: readonly MainTimelineItem[], running?: MainRunningTurn) =>
  applyFrame(LOADING_TIMELINE, {
    kind: "start",
    mainSessionId: "m",
    items,
    ...(running === undefined ? {} : { running }),
    pending: [],
  } satisfies MainTimelineFrame)

const failedTurn = (message = "boom"): MainTimelineItem => ({
  ...base,
  kind: "turn",
  id: "t",
  outcome: {
    kind: "failed",
    code: "TOOL_REGISTRY_UNAVAILABLE",
    message,
  },
})

const stoppedTurn = (): MainTimelineItem => ({
  ...base,
  kind: "turn",
  id: "t",
  outcome: { kind: "stopped", by: "system" },
})

const person = (id: string): MainTimelineItem => ({
  ...base,
  kind: "person",
  id,
  author: { kind: "web" },
  text: id,
  images: [],
  files: [],
})

describe("the timeline while loading", () => {
  it("shows bubble skeletons instead of the loading sentence", () => {
    const html = draw(LOADING_TIMELINE)
    expect(html).toContain('data-dshb-main-view-skeleton=""')
    expect(html).toContain('class="dshb-mv-skeleton-bubble"')
    expect(html).not.toContain('class="dshb-mv-status"')
  })

  it("waits for the bot's reading view before it opens", () => {
    const ready = started([person("a")])
    expect(drawReading({ state: "loading" }, ready)).toContain('data-dshb-main-view-skeleton=""')
    expect(drawReading({ state: "failed" }, ready)).toContain('data-dshb-main-view=""')
    expect(drawReading({ state: "failed" }, ready)).not.toContain("data-dshb-main-view-skeleton")
  })

  it("marks the first unread item from the reading view", () => {
    const ready = started([person("a"), person("b")])
    const html = drawReading(
      {
        state: "ready",
        revision: 0,
        manual: false,
        unread: 1,
        first: { id: "b", sessionId: "m", seq: 2 },
        canMarkUnread: false,
      },
      ready,
    )
    expect(html).toContain('data-dshb-main-view-unread=""')
    expect(html.indexOf("data-dshb-main-view-unread")).toBeLessThan(
      html.indexOf('data-dshb-main-view-item="b"'),
    )
  })
})

describe("the progress row while the connection is lost", () => {
  it("stays visible, says it waits for the connection, and stops its clock", () => {
    const ready = started([], RUNNING)
    const html = draw(streamLost(ready, "gone"))
    expect(html).toContain('data-dshb-main-view-progress=""')
    expect(html).toContain('data-paused=""')
    expect(html).toContain("mainView.progress.waiting")
    expect(html).not.toContain("mainView.doing.thinking")
  })
})

describe("a failed or stopped turn", () => {
  it("names a tool registry failure as a DSH restart and hides the raw text in details", () => {
    const html = draw(started([failedTurn("The selected tool registry is unavailable.")]))
    expect(html).toContain("mainView.turnFailure.dshRestart")
    expect(html).toContain("mainView.details")
    expect(html).toContain("The selected tool registry is unavailable.")
    expect(html).toContain("mainView.continue")
    expect(html).not.toContain("mainView.failedTurn")
  })

  it("offers to ask for the continuation only when the latest turn is unfinished", () => {
    expect(draw(started([failedTurn()]))).toContain("mainView.continue")
    expect(draw(started([stoppedTurn()]))).toContain("mainView.continue")
    expect(draw(started([failedTurn(), person("after")]))).not.toContain("mainView.continue")
    expect(draw(started([failedTurn()], RUNNING))).not.toContain("mainView.continue")
    expect(continuableTurnId([failedTurn()], undefined)).toBe("t")
    expect(continuableTurnId([failedTurn()], RUNNING)).toBeUndefined()
  })

  it("maps known failure codes and keeps unknown ones generic", () => {
    expect(turnFailureKey("TOOL_REGISTRY_UNAVAILABLE")).toBe("mainView.turnFailure.dshRestart")
    expect(turnFailureKey("RATE_LIMIT")).toBe("mainView.turnFailure.rateLimit")
    expect(turnFailureKey("SOME_NEW_CODE")).toBe("mainView.turnFailure.unknown")
  })
})

describe("the activity line after a question was answered", () => {
  it("leaves the time spent waiting for the answer out of the work time", () => {
    const activity: MainTimelineItem = {
      ...base,
      kind: "activity",
      id: "a",
      turn: 1,
      startedAt: 0,
      endedAt: 60_000,
      waitingMs: 50_000,
      toolCalls: 1,
    }
    const html = draw(started([activity]))
    expect(html).toContain("mainView.duration.second(10)")
    expect(html).not.toContain("mainView.duration.minute")
  })
})

describe("an image in a person's message", () => {
  it("stays idle until it comes into view", () => {
    const html = draw(
      started([
        {
          ...base,
          kind: "person",
          id: "p",
          author: { kind: "web" },
          text: "",
          images: [
            { attachmentId: "i", mediaType: "image/png", bytes: 3, width: 100, height: 100 },
          ],
          files: [],
        },
      ]),
    )
    expect(html).toContain('data-state="idle"')
    expect(html).not.toContain("<img")
  })
})

describe("the layout protections of the timeline", () => {
  it("keeps the content clear of the back-to-bottom button", () => {
    expect(MAIN_VIEW_CSS).toMatch(
      /\.dshb-mv-column \{[^}]*padding-right: var\(--dshb-mv-tail-clearance\)/u,
    )
  })

  it("blurs the right edge of a table that continues sideways", () => {
    expect(MAIN_VIEW_CSS).toMatch(
      /\.dshb-mv-markdown \.dshb-md-table\[data-overflow-right\] \{[^}]*mask-image: linear-gradient/u,
    )
  })

  it("makes the tap targets of the timeline large enough on a coarse pointer", () => {
    expect(MAIN_VIEW_CSS).toMatch(/@media \(pointer: coarse\) \{[\s\S]*min-width: 44px;/u)
    expect(MAIN_VIEW_CSS).toMatch(
      /@media \(pointer: coarse\) \{[\s\S]*\.dshb-mv-flow-row \{ min-height: 44px;/u,
    )
    expect(MAIN_VIEW_CSS).toMatch(
      /@media \(pointer: coarse\) \{[\s\S]*\.dshb-mv-tail-button \{ width: 44px;/u,
    )
  })
})
