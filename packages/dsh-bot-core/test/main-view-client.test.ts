import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
import type { MainViewClient } from "../src/client/main-view/client"
import { ImageViewer } from "../src/client/main-view/ImageViewer"
import { MainTimeline } from "../src/client/main-view/MainTimeline"
import { createTimelineModel, type TimelineFeed } from "../src/client/main-view/model"
import type { PresentedImages } from "../src/client/main-view/presented-images"
import { GROUP_GAP_MS, timelineRows } from "../src/client/main-view/rows"
import {
  applyFrame,
  LOADING_TIMELINE,
  pageFailed,
  pageLoaded,
  pageLoading,
  streamLost,
  type TimelineState,
} from "../src/client/main-view/state"
import { markdownNodes } from "../src/client/markdown"
import { createElementSeats } from "../src/client/seats"
import type { StreamHandle } from "../src/client/types"
import type {
  MainBotReply,
  MainMessageAuthor,
  MainPersonMessage,
  MainTimelineFrame,
  MainTimelineItem,
  MainTimelinePage,
} from "../src/shared/main-view"
import { t, value } from "./support/client"
import { timelineProps } from "./support/main-view"

const ALICE: MainMessageAuthor = {
  kind: "channel",
  channel: "Discord",
  place: "DM",
  name: "Alice",
  handle: "alice",
  owner: true,
  bot: false,
}

const person = (
  id: string,
  at: number,
  author: MainMessageAuthor = { kind: "web" },
  seq = at,
): MainPersonMessage => ({
  kind: "person",
  id,
  sessionId: "m",
  seq,
  at,
  author,
  text: `text ${id}`,
  images: [],
  files: [],
})

const reply = (id: string, at: number, seq = at): MainBotReply => ({
  kind: "reply",
  id,
  sessionId: "m",
  seq,
  at,
  text: `**reply** ${id}`,
  interrupted: false,
  undelivered: [],
})

const start = (
  items: MainTimelineItem[],
  earlier?: { sessionId: string; seq: number },
): MainTimelineFrame => ({
  kind: "start",
  mainSessionId: "m",
  items,
  ...(earlier === undefined ? {} : { earlier }),
  pending: [],
})

const RUNNING = { sessionId: "m", turn: 1, startedAt: 1, silent: false }

describe("timeline state", () => {
  it("keeps older held items on a start frame and drops duplicates", () => {
    const first = applyFrame(
      LOADING_TIMELINE,
      start([person("a", 1), person("b", 2)], { sessionId: "old", seq: 9 }),
    )
    expect(first).toMatchObject({ status: "ready", earlier: { kind: "more" } })
    const next = applyFrame(first, {
      kind: "next",
      mainSessionId: "new",
      items: [reply("c", 3)],
      updated: [],
      running: RUNNING,
      pending: [],
    })
    expect(next).toMatchObject({ mainSessionId: "new", running: RUNNING })
    if (next.status !== "ready") throw new Error("not ready")
    expect(next.items.map((item) => item.id)).toEqual(["a", "b", "c"])
    expect(applyFrame(next, start([person("b", 2), reply("d", 4)]))).toMatchObject({
      items: [{ id: "a" }, { id: "b" }, { id: "d" }],
      earlier: { kind: "more", cursor: { sessionId: "old", seq: 9 } },
    })
  })

  it("applies a resume frame without dropping older pages and refreshes mutable items", () => {
    const first = applyFrame(
      LOADING_TIMELINE,
      start([person("a", 1), person("b", 2)], { sessionId: "old", seq: 9 }),
    )
    const lost = streamLost(first, "gone")
    const resumed = applyFrame(lost, {
      kind: "resume",
      mainSessionId: "m",
      items: [person("c", 3)],
      updated: [{ ...person("a", 1), text: "changed" }],
      running: RUNNING,
      pending: [],
    })
    expect(resumed).toMatchObject({
      status: "ready",
      reconnecting: false,
      reconnects: 1,
      running: RUNNING,
      earlier: { kind: "more", cursor: { sessionId: "old", seq: 9 } },
      items: [{ id: "a", text: "changed" }, { id: "b" }, { id: "c" }],
    })
  })

  it("keeps the items and running turn while reconnecting, and fails only without any", () => {
    const ready = applyFrame(LOADING_TIMELINE, { ...start([person("a", 1)]), running: RUNNING })
    const lost = streamLost(ready, "gone")
    expect(lost).toMatchObject({ status: "ready", reconnecting: true })
    expect(lost).toMatchObject({ running: RUNNING })
    expect(streamLost(LOADING_TIMELINE, undefined)).toBe(LOADING_TIMELINE)
    expect(streamLost(LOADING_TIMELINE, "gone")).toEqual({ status: "failed", message: "gone" })
  })

  it("prepends an older page for the cursor it was read from, and only that", () => {
    const cursor = { sessionId: "m", seq: 5 }
    let state: TimelineState = applyFrame(LOADING_TIMELINE, start([person("e", 5)], cursor))
    state = pageLoading(state, cursor)
    expect(state).toMatchObject({ earlier: { kind: "loading" } })
    const page: MainTimelinePage = {
      items: [person("d", 4)],
      earlier: { sessionId: "old", seq: 3 },
    }
    expect(pageLoaded(state, { sessionId: "m", seq: 4 }, page)).toBe(state)
    const loaded = pageLoaded(state, cursor, page)
    expect(loaded).toMatchObject({
      items: [{ id: "d" }, { id: "e" }],
      earlier: { kind: "more", cursor: { sessionId: "old" } },
    })
    expect(
      pageFailed(pageLoading(loaded, { sessionId: "old", seq: 3 }), {
        sessionId: "old",
        seq: 3,
      }),
    ).toMatchObject({
      earlier: { kind: "failed", cursor: { sessionId: "old", seq: 3 } },
    })
  })
})

describe("unread rows", () => {
  const day = (at: number) => (at < 1000 ? "2026-11-25" : "2026-11-26")
  const at = (id: string) => ({ kind: "item" as const, id })

  it("inserts an unread line and splits a group of the same speaker", () => {
    const rows = timelineRows(
      [person("a", 1), person("b", 2), person("c", 3)],
      day,
      undefined,
      at("b"),
    )
    expect(rows.map((row) => row.kind)).toEqual(["day", "person", "unread", "person"])
    expect(rows[1]).toMatchObject({ messages: [{ id: "a" }] })
    expect(rows[3]).toMatchObject({ messages: [{ id: "b" }, { id: "c" }] })
  })

  it("splits a bot group", () => {
    const rows = timelineRows([reply("r1", 1), reply("r2", 2)], day, undefined, at("r2"))
    expect(rows.map((row) => row.kind)).toEqual(["day", "bot", "unread", "bot"])
    expect(rows[1]).toMatchObject({ entries: [{ id: "r1" }] })
    expect(rows[3]).toMatchObject({ entries: [{ id: "r2" }] })
  })

  it("puts the unread line after the day line when the day changes", () => {
    const rows = timelineRows([person("a", 1), reply("r", 1001)], day, undefined, at("r"))
    expect(rows.map((row) => row.kind)).toEqual(["day", "person", "day", "unread", "bot"])
  })

  it("puts the unread line before the first item", () => {
    const rows = timelineRows([person("a", 1)], day, undefined, at("a"))
    expect(rows.map((row) => row.kind)).toEqual(["day", "unread", "person"])
  })

  it("puts the unread line before the oldest loaded item when the first unread is not loaded", () => {
    const rows = timelineRows([person("a", 1), person("b", 2)], day, undefined, { kind: "start" })
    expect(rows.map((row) => row.kind)).toEqual(["day", "unread", "person"])
  })

  it("adds no unread line for an unknown or missing id", () => {
    expect(timelineRows([person("a", 1)], day).map((row) => row.kind)).toEqual(["day", "person"])
    expect(
      timelineRows([person("a", 1)], day, undefined, at("gone")).map((row) => row.kind),
    ).toEqual(["day", "person"])
  })
})

describe("timelineRows", () => {
  const dayOf = (at: number) => (at < 1000 ? "2026-11-25" : "2026-11-26")

  it("groups one speaker's close messages and puts a day line where the day changes", () => {
    const rows = timelineRows(
      [
        person("a", 1),
        person("b", 2),
        person("c", 3, ALICE),
        reply("r1", 4),
        {
          kind: "presented",
          id: "p",
          sessionId: "m",
          seq: 5,
          at: 5,
          files: [{ path: "/w/a.pdf", name: "a.pdf" }],
        },
        person("late", GROUP_GAP_MS + 10),
        reply("r2", GROUP_GAP_MS + 20),
        {
          kind: "turn",
          id: "t",
          sessionId: "m",
          seq: 2001,
          at: 2001,
          outcome: { kind: "stopped", by: "user" },
        },
        reply("r3", GROUP_GAP_MS + 40),
      ],
      dayOf,
    )
    expect(rows.map((row) => row.kind)).toEqual([
      "day",
      "person",
      "person",
      "bot",
      "day",
      "person",
      "bot",
      "turn",
      "bot",
    ])
    expect(rows[1]).toMatchObject({ messages: [{ id: "a" }, { id: "b" }] })
    expect(rows[3]).toMatchObject({ entries: [{ id: "r1" }, { id: "p" }] })
  })
})

function client(pages: MainTimelinePage[]): MainViewClient & {
  frames: { push(frame: MainTimelineFrame): void; fail(error: Error): void; retry(): void }
} {
  const queue: (MainTimelineFrame | Error)[] = []
  let wake: (() => void) | undefined
  const generation = value<object | undefined>({})
  const handle: StreamHandle<MainTimelineFrame> = {
    async *[Symbol.asyncIterator]() {
      while (true) {
        const next = queue.shift()
        if (next instanceof Error) throw next
        if (next !== undefined) {
          yield next
          continue
        }
        await new Promise<void>((resolve) => {
          wake = resolve
        })
      }
    },
    dispose() {},
  } as StreamHandle<MainTimelineFrame>
  return {
    generation,
    watch: async () => () => handle,
    page: vi.fn(async () => pages.shift() as MainTimelinePage),
    image: async () => ({ mediaType: "image/png", data: "" }),
    decide: async () => ({ kind: "unreachable", failure: "connection" }),
    frames: {
      push(frame) {
        queue.push(frame)
        wake?.()
      },
      fail(error) {
        queue.push(error)
        wake?.()
      },
      retry() {
        generation.set({})
      },
    },
  }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe("createTimelineModel", () => {
  it("follows the stream and reads one older page at a time", async () => {
    const remote = client([{ items: [person("old", 1)] }])
    const model = createTimelineModel(remote, "x")
    remote.frames.push(start([person("new", 9)], { sessionId: "m", seq: 9 }))
    await settle()
    await settle()
    expect(model.getSnapshot()).toMatchObject({ status: "ready", earlier: { kind: "more" } })
    model.loadEarlier()
    model.loadEarlier()
    expect(remote.page).toHaveBeenCalledTimes(1)
    await settle()
    expect(model.getSnapshot()).toMatchObject({
      items: [{ id: "old" }, { id: "new" }],
      earlier: { kind: "none" },
    })
    model.loadEarlier()
    expect(remote.page).toHaveBeenCalledTimes(1)
    model.dispose()
  })

  it("reads an earlier page again when the stream resumes after its failure", async () => {
    const remote = client([])
    remote.page = vi
      .fn()
      .mockRejectedValueOnce(new Error("Failed to fetch"))
      .mockResolvedValueOnce({ items: [person("old", 1)] })
    const model = createTimelineModel(remote, "x")
    remote.frames.push(start([person("new", 9)], { sessionId: "m", seq: 9 }))
    await settle()
    await settle()
    model.loadEarlier()
    await settle()
    expect(model.getSnapshot()).toMatchObject({ earlier: { kind: "failed" } })
    remote.frames.fail(new Error("Failed to fetch"))
    await settle()
    expect(model.getSnapshot()).toMatchObject({ reconnecting: true })
    remote.frames.retry()
    await settle()
    await settle()
    remote.frames.push({
      kind: "resume",
      mainSessionId: "m",
      items: [],
      updated: [],
      pending: [],
    })
    await settle()
    await settle()
    expect(remote.page).toHaveBeenCalledTimes(2)
    expect(model.getSnapshot()).toMatchObject({
      items: [{ id: "old" }, { id: "new" }],
      earlier: { kind: "none" },
    })
    model.dispose()
  })
})

const feedOf = (state: TimelineState): TimelineFeed => ({ ...value(state), loadEarlier() {} })

const pendingImages: PresentedImages = {
  load: () => new Promise<string | undefined>(() => {}),
  dispose() {},
}

const draw = (state: TimelineState) =>
  renderToStaticMarkup(
    createElement(MainTimeline, {
      ...timelineProps({ presentedImages: pendingImages }),
      feed: feedOf(state),
    }),
  )

describe("MainTimeline", () => {
  it("draws people with their route, the bot's replies as Markdown and the beginning", () => {
    const html = draw(
      applyFrame(LOADING_TIMELINE, {
        ...start([
          {
            ...person("a", 1, ALICE),
            images: [
              { attachmentId: "i", mediaType: "image/png", bytes: 3, width: 480, height: 240 },
            ],
            files: [
              { name: "notes.txt", size: "35 B", path: "/home/bot/workspace/.inbox/x/notes.txt" },
            ],
          },
          person("b", 2 + GROUP_GAP_MS * 2),
          reply("r", 3 + GROUP_GAP_MS * 2),
          {
            kind: "turn",
            id: "t",
            sessionId: "m",
            seq: 9,
            at: 4 + GROUP_GAP_MS * 2,
            outcome: { kind: "failed", code: "UNKNOWN", message: "boom" },
          },
        ]),
        running: RUNNING,
      }),
    )
    expect(html).toContain('data-dshb-main-view-beginning=""')
    expect(html).toContain(">Alice</span>")
    expect(html).toContain('title="@alice"')
    expect(html).toContain("mainView.owner")
    expect(html).toContain("Discord · DM")
    expect(html).toContain("mainView.you")
    expect(html).toContain("mainView.web")
    expect(html).toContain('style="width:240px;height:120px"')
    expect(html).toContain("notes.txt")
    expect(html).toContain("<strong>reply</strong>")
    expect(html).toContain("mainView.turnFailure.unknown")
    expect(html).toContain("mainView.details")
    expect(html).toContain("boom")
    expect(html).toContain("data-dshb-main-view-progress")
  })

  it("shows a presented image in place and keeps the other files as chips", () => {
    const html = draw(
      applyFrame(LOADING_TIMELINE, {
        ...start([
          {
            kind: "presented",
            id: "p",
            sessionId: "m",
            seq: 1,
            at: 1,
            files: [
              {
                path: "/home/bot/workspace/output/yuuhi.png",
                name: "yuuhi.png",
                description: "Sunset",
              },
              { path: "/home/bot/workspace/output/report.pdf", name: "report.pdf" },
            ],
          },
        ]),
      }),
    )
    expect(html).toContain('data-dshb-presented-image=""')
    expect(html).toContain("mainView.image")
    expect(html.split('data-presented=""')).toHaveLength(2)
    expect(html).toContain('title="/home/bot/workspace/output/report.pdf"')
    expect(html).not.toContain('title="/home/bot/workspace/output/yuuhi.png"')
  })

  it("says it is loading older messages while there are more, and why they failed", () => {
    const more = applyFrame(LOADING_TIMELINE, start([person("a", 1)], { sessionId: "m", seq: 1 }))
    expect(draw(more)).toContain("mainView.earlierMore")
    expect(draw(more)).not.toContain("data-dshb-main-view-beginning")
    const loading = pageLoading(more, { sessionId: "m", seq: 1 })
    expect(draw(loading)).toContain("mainView.earlierLoading")
    const failed = pageFailed(loading, { sessionId: "m", seq: 1 })
    expect(draw(failed)).toContain("mainView.earlierFailed")
    expect(draw(failed)).not.toContain("Failed to fetch")
    expect(draw({ status: "failed", message: "no" })).toContain("mainView.failed")
    expect(draw({ status: "failed", message: "no" })).not.toContain("mainView.failed(no)")
  })
})

describe("ImageViewer", () => {
  it("shows the image in a dialog with a close button", () => {
    const html = renderToStaticMarkup(
      createElement(ImageViewer, {
        t,
        src: "blob:1",
        alt: "Sunset",
        onClose() {},
      }),
    )
    expect(html).toContain('role="dialog"')
    expect(html).toContain('aria-modal="true"')
    expect(html).toContain('aria-label="Sunset"')
    expect(html).toContain('src="blob:1"')
    expect(html).toContain('alt="Sunset"')
    expect(html).toContain("mainView.closeImage")
  })
})

describe("ElementSeats", () => {
  it("offers one seat per session and releases only its own", () => {
    const seats = createElementSeats()
    const first = {} as HTMLElement
    const second = {} as HTMLElement
    const releaseFirst = seats.offer("m", first)
    const releaseSecond = seats.offer("m", second)
    releaseFirst()
    expect(seats.getSnapshot().m).toBe(second)
    releaseSecond()
    expect(seats.getSnapshot()).toEqual({})
  })
})

describe("Markdown ordered lists", () => {
  it("keeps the number a list starts at", () => {
    expect(markdownNodes("3. three\n4. four")).toEqual([
      {
        kind: "list",
        ordered: true,
        start: 3,
        items: [[{ kind: "text", text: "three" }], [{ kind: "text", text: "four" }]],
      },
    ])
    expect(markdownNodes("1. one")[0]).not.toHaveProperty("start")
  })
})
