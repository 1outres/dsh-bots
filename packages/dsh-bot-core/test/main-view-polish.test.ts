import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, describe, expect, it, vi } from "vitest"
import { MainTimeline } from "../src/client/main-view/MainTimeline"
import type { TimelineFeed } from "../src/client/main-view/model"
import { applyFrame, LOADING_TIMELINE, type TimelineState } from "../src/client/main-view/state"
import { MAIN_VIEW_CSS } from "../src/client/styles-main-view"
import type { MainTimelineItem } from "../src/shared/main-view"
import { bot, t, value } from "./support/client"

const feedOf = (state: TimelineState): TimelineFeed => ({ ...value(state), loadEarlier() {} })

const draw = (items: MainTimelineItem[]) =>
  renderToStaticMarkup(
    createElement(MainTimeline, {
      t,
      bot: bot("x", "m"),
      feed: feedOf(
        applyFrame(LOADING_TIMELINE, {
          kind: "start",
          mainSessionId: "m",
          items,
          pending: [],
        }),
      ),
      images: { load: () => new Promise<string>(() => {}), dispose() {} },
      presentedImages: { load: () => new Promise<string | undefined>(() => {}), dispose() {} },
      openFile() {},
    }),
  )

const base = { sessionId: "m", seq: 1 }
const AT = Date.UTC(2026, 11, 10, 3, 4)

const message = (text: string): MainTimelineItem => ({
  ...base,
  kind: "person",
  id: "p",
  at: AT,
  author: { kind: "web" },
  text,
  images: [],
  files: [],
})

const reply = (text: string): MainTimelineItem => ({
  ...base,
  kind: "reply",
  id: "r",
  at: AT,
  text,
  interrupted: false,
  undelivered: [],
})

const stopped = (by: "user" | "system"): MainTimelineItem => ({
  ...base,
  kind: "turn",
  id: "t",
  at: AT,
  outcome: { kind: "stopped", by },
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("MainTimeline polish", () => {
  it("tells a stop by the user from an interruption by the system", () => {
    expect(draw([stopped("user")])).toContain("mainView.stoppedTurn")
    const system = draw([stopped("system")])
    expect(system).toContain("mainView.interruptedTurn")
    expect(system).not.toContain("mainView.stoppedTurn")
  })

  it("gives every time the full date and time as its title", () => {
    const html = draw([message("hi")])
    expect(html).toMatch(
      /<time class="dshb-mv-time" dateTime="2026-12-10T03:04:00.000Z" title="[^"]+2026[^"]+">/u,
    )
  })

  it("links only http and https URLs in a person's message, as elements", () => {
    const html = draw([message("go https://example.com/a now <b>x</b> javascript:alert(1)")])
    expect(html).toContain(
      '<a href="https://example.com/a" target="_blank" rel="noopener noreferrer">https://example.com/a</a>',
    )
    expect(html).toContain("&lt;b&gt;x&lt;/b&gt;")
    expect(html).not.toContain('href="javascript')
  })

  it("offers copy on a message, a reply and a code block when the clipboard can be written", () => {
    vi.stubGlobal("navigator", { clipboard: { writeText: vi.fn() } })
    const html = draw([message("hi"), reply("text\n\n```ts\nconst a = 1\n```")])
    expect(html.split('class="dshb-mv-action"')).toHaveLength(4)
    expect(html).toContain('aria-label="mainView.copy"')
    expect(html).toContain('<span class="dshb-mv-code-language">ts</span>')
    expect(html).toContain('class="dshb-mv-code-body" tabindex="0"')
  })

  it("shows no copy button when the clipboard cannot be written", () => {
    vi.stubGlobal("navigator", {})
    const html = draw([message("hi"), reply("```\ncode\n```")])
    expect(html).not.toContain("dshb-mv-action")
    expect(html).not.toContain("dshb-mv-code-banner")
    expect(html).toContain("dshb-mv-code-body")
  })

  it("can take the keyboard focus on the log", () => {
    expect(draw([message("hi")])).toMatch(/<div class="dshb-mv-column" role="log" tabindex="0"/u)
  })
})

describe("Markdown tables in the Main view", () => {
  it("keep the cells from breaking at every character and scroll sideways instead", () => {
    expect(MAIN_VIEW_CSS).toMatch(
      /\.dshb-mv-markdown \.dshb-md-table \{[^}]*overflow-wrap: normal;[^}]*word-break: normal;/u,
    )
    expect(MAIN_VIEW_CSS).toMatch(
      /\.dshb-mv-markdown \.dshb-md-table table \{ width: max-content; max-width: none; \}/u,
    )
    expect(MAIN_VIEW_CSS).toMatch(/td \{[^}]*min-width: 100px;/u)
  })
})
