import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
import { feedbackActions } from "../src/client/feedback/actions"
import {
  FeedbackList,
  FeedbackReport,
  FeedbackSection,
} from "../src/client/feedback/FeedbackSection"
import { feedbackMarkdown } from "../src/client/feedback/markdown"
import {
  createFeedbackFeed,
  type FeedbackFeed,
  type FeedbackState,
} from "../src/client/feedback/model"
import {
  DEFAULT_FEEDBACK_FILTER,
  feedbackDetail,
  filterChoices,
  filterReports,
  reportOfDetail,
  reportQueryKey,
  statusTone,
} from "../src/client/feedback/view"
import { createGlobalSettingsSections } from "../src/client/global-settings/sections"
import { FEEDBACK_EN, FEEDBACK_JA } from "../src/client/i18n-feedback"
import { createStore } from "../src/client/observable"
import type { BotCoreRemote, RemoteMount } from "../src/client/remote"
import { startRefresh } from "../src/client/ui/query"
import { followFeedbackSection } from "../src/client/wiring/feedback"
import type { BotFeedbackView, FeedbackReportView, FeedbackSummary } from "../src/shared/feedback"
import { t, value } from "./support/client"

const SOURCE = {
  sessionId: "s-1",
  sessionKind: "schedule",
  version: "0.4.2",
  dshVersion: "0.2.2-rc.5",
  model: { provider: "deepseek", model: "deepseek-v4" },
} as const

const summary = (id: string, change: Partial<FeedbackSummary> = {}): FeedbackSummary => ({
  id,
  bot: { botId: "a", name: "Mia", deleted: false },
  kind: "bug",
  status: "new",
  title: `Report ${id}`,
  occurrences: 1,
  createdAt: 1,
  lastAt: 1,
  sessionKind: "main",
  ...change,
})

const detail = (change: Partial<FeedbackReportView> = {}): FeedbackReportView => ({
  id: "fb-1",
  bot: { botId: "a", name: "Mia", deleted: false },
  kind: "bug",
  status: "new",
  title: "browser_fill_credential refuses an iframe",
  tried: "Sign in to the bank",
  happened: "The field was not found\nin the iframe",
  workaround: "Typed it with the desktop",
  wanted: "Fill fields inside iframes",
  tools: ["browser_fill_credential"],
  connectors: ["browser"],
  origin: SOURCE,
  createdAt: Date.UTC(2026, 10, 29, 8, 12),
  lastAt: Date.UTC(2026, 11, 1, 1, 40),
  occurrences: 3,
  recent: [
    {
      ...SOURCE,
      sessionKind: "main",
      at: Date.UTC(2026, 11, 1, 1, 40),
      happened: "Again on the login page",
      workaround: "Typed it",
    },
  ],
  ...change,
})

describe("feedbackMarkdown", () => {
  it("writes the report for an issue, in English, without the bot, its session or the report id", () => {
    const text = feedbackMarkdown(detail())
    expect(text).toBe(
      [
        "## [Bug] browser_fill_credential refuses an iframe",
        "",
        "- dsh-bots: 0.4.2",
        "- DSH: 0.2.2-rc.5",
        "- Model: deepseek/deepseek-v4",
        "- Session: Schedule",
        "- Seen: 3 times (first 2026-11-29 08:12 UTC, last 2026-12-01 01:40 UTC)",
        "- Tools: browser_fill_credential",
        "- Connectors: browser",
        "",
        "### What the bot tried",
        "",
        "Sign in to the bank",
        "",
        "### What happened",
        "",
        "The field was not found",
        "in the iframe",
        "",
        "### Workaround",
        "",
        "Typed it with the desktop",
        "",
        "### What would help",
        "",
        "Fill fields inside iframes",
        "",
        "### Later occurrences",
        "",
        "- 2026-12-01 01:40 UTC · Main · dsh-bots 0.4.2 · DSH 0.2.2-rc.5 · deepseek/deepseek-v4: Again on the login page (workaround: Typed it)",
        "",
      ].join("\n"),
    )
    expect(text).not.toContain("Mia")
    expect(text).not.toContain("s-1")
    expect(text).not.toContain("fb-1")
  })

  it("leaves out what the report does not have", () => {
    const { workaround: _workaround, ...rest } = detail({
      tools: [],
      connectors: [],
      recent: [],
      occurrences: 1,
    })
    const text = feedbackMarkdown(rest)
    expect(text).not.toContain("### Workaround")
    expect(text).not.toContain("### Later occurrences")
    expect(text).not.toContain("- Tools:")
    expect(text).not.toContain("- Connectors:")
    expect(text).toContain("- Seen: once (2026-11-29 08:12 UTC)")
  })

  it("keeps a multi-line occurrence inside its list item", () => {
    const text = feedbackMarkdown(detail({ recent: [{ ...SOURCE, at: 0, happened: "one\ntwo" }] }))
    expect(text).toContain("deepseek/deepseek-v4: one\n  two")
  })
})

describe("the feedback list", () => {
  const reports = [
    summary("a-new", { lastAt: 5 }),
    summary("a-done", { lastAt: 9, status: "done" }),
    summary("b-ack", {
      lastAt: 7,
      status: "acknowledged",
      kind: "idea",
      bot: { botId: "b", name: "Nova", deleted: false },
    }),
    summary("gone", { lastAt: 3, bot: { botId: "z", name: "Old", deleted: true } }),
  ]

  it("shows the open reports by default, newest first", () => {
    expect(filterReports(reports, DEFAULT_FEEDBACK_FILTER).map((report) => report.id)).toEqual([
      "b-ack",
      "a-new",
      "gone",
    ])
  })

  it("narrows by bot, status and kind", () => {
    const ids = (filter: Parameters<typeof filterReports>[1]) =>
      filterReports(reports, filter).map((report) => report.id)
    expect(ids({ bot: "a", status: "all", kind: "all" })).toEqual(["a-done", "a-new"])
    expect(ids({ bot: "all", status: "done", kind: "all" })).toEqual(["a-done"])
    expect(ids({ bot: "all", status: "open", kind: "idea" })).toEqual(["b-ack"])
    expect(ids({ bot: "z", status: "all", kind: "all" })).toEqual(["gone"])
  })

  it("offers every bot that has a switch or a report, deleted ones by their recorded name", () => {
    const view: BotFeedbackView = {
      enabled: true,
      bots: [
        { botId: "a", name: "Mia", enabled: true, open: 1 },
        { botId: "c", name: "Kai", enabled: false, open: 0 },
      ],
      workspaces: [],
      reports,
    }
    expect(filterChoices(t, view).bots.map((choice) => [choice.value, choice.label])).toEqual([
      ["all", "feedback.filter.allBots"],
      ["a", "Mia"],
      ["c", "Kai"],
      ["b", "Nova"],
      ["z", "Old (feedback.deleted)"],
    ])
  })

  it("names its detail pages by report", () => {
    expect(reportOfDetail(feedbackDetail("fb-1"))).toBe("fb-1")
    expect(reportOfDetail(null)).toBeUndefined()
    expect(reportOfDetail("other")).toBeUndefined()
  })

  it("marks a new report as waiting and a done one as finished", () => {
    expect(statusTone("new")).toBe("warning")
    expect(statusTone("acknowledged")).toBe("idle")
    expect(statusTone("done")).toBe("success")
    expect(statusTone("wontfix")).toBe("idle")
  })
})

const ready = (view: BotFeedbackView): FeedbackState => ({ status: "ready", view })

function fakeFeed(
  state: FeedbackState,
  report = detail(),
): FeedbackFeed & {
  calls: string[]
} {
  const store = value(state)
  const calls: string[] = []
  return {
    calls,
    getSnapshot: store.getSnapshot,
    subscribe: store.subscribe,
    report: async (id) => {
      calls.push(`report ${id}`)
      return report
    },
    setFeatureEnabled: async (enabled) => {
      calls.push(`feature ${enabled}`)
      return (state as { view: BotFeedbackView }).view
    },
    setEnabled: async (botId, enabled) => {
      calls.push(`enabled ${botId} ${enabled}`)
      return (state as { view: BotFeedbackView }).view
    },
    setWorkspaceEnabled: async (workspaceId, enabled) => {
      calls.push(`workspace ${workspaceId} ${enabled}`)
      return (state as { view: BotFeedbackView }).view
    },
    setStatus: async (id, status) => {
      calls.push(`status ${id} ${status}`)
      return (state as { view: BotFeedbackView }).view
    },
    deleteReport: async (id) => {
      calls.push(`delete ${id}`)
      return (state as { view: BotFeedbackView }).view
    },
  }
}

const page = (detailId: string | null = null) => ({
  detail: detailId,
  open: vi.fn(),
  replace: vi.fn(),
  back: vi.fn(),
})

const render = (feed: FeedbackFeed, detailId: string | null = null) =>
  renderToStaticMarkup(
    createElement(FeedbackSection, {
      t,
      page: page(detailId),
      close: () => {},
      confirm: async () => true,
      feedback: feed,
    }),
  )

describe("FeedbackSection", () => {
  const view: BotFeedbackView = {
    enabled: true,
    bots: [
      { botId: "a", name: "Mia", enabled: true, open: 1 },
      { botId: "b", name: "Nova", enabled: false, open: 0 },
    ],
    workspaces: [],
    reports: [
      summary("fb-1", { title: "<b>bold</b>", occurrences: 3 }),
      summary("fb-2", { bot: { botId: "z", name: "Old", deleted: true } }),
    ],
  }

  it("lists the bots with their switches and the open reports with their status", () => {
    const html = render(fakeFeed(ready(view)))
    expect(html).toContain('data-dshb-feedback-bot="a"')
    expect(html).toContain('aria-checked="true"')
    expect(html).toContain('aria-checked="false"')
    expect(html).toContain('data-dshb-feedback-report="fb-1"')
    expect(html).toContain("&lt;b&gt;bold&lt;/b&gt;")
    expect(html).toContain("feedback.status.new")
    expect(html).toContain("Old (feedback.deleted)")
  })

  it("says when there is nothing to show, while loading and when it failed", () => {
    expect(
      render(fakeFeed(ready({ enabled: true, bots: [], workspaces: [], reports: [] }))),
    ).toContain("feedback.empty")
    expect(render(fakeFeed({ status: "loading" }))).toContain("feedback.loading")
    expect(
      render(fakeFeed({ status: "failed", failure: { kind: "refused", message: "no" } })),
    ).toContain("feedback.unavailable(no)")
  })

  it("opens a report's page while its detail loads", () => {
    const html = render(fakeFeed(ready(view)), feedbackDetail("fb-1"))
    expect(html).toContain("feedback.detail.loading")
  })
})

describe("createFeedbackFeed", () => {
  it("follows the Remote's watch and calls its operations", async () => {
    const handles: { push(view: BotFeedbackView): void }[] = []
    const calls: string[] = []
    const remote = {
      watch: () => {
        const queue: BotFeedbackView[] = []
        let wake: (() => void) | undefined
        handles.push({
          push(next) {
            queue.push(next)
            wake?.()
          },
        })
        return {
          dispose: () => {},
          async *[Symbol.asyncIterator]() {
            while (true) {
              const next = queue.shift()
              if (next !== undefined) {
                yield next
                continue
              }
              await new Promise<void>((resolve) => {
                wake = resolve
              })
            }
          },
        }
      },
      report: async (id: string) => {
        calls.push(`report ${id}`)
        return { ok: true, value: detail() }
      },
      setEnabled: async (botId: string, enabled: boolean) => {
        calls.push(`enabled ${botId} ${enabled}`)
        return { ok: false, error: { message: "only the owner" } }
      },
      setWorkspaceEnabled: async (workspaceId: string, enabled: boolean) => {
        calls.push(`workspace ${workspaceId} ${enabled}`)
        return { ok: true, value: { enabled: true, bots: [], workspaces: [], reports: [] } }
      },
      setStatus: async () => ({
        ok: true,
        value: { enabled: true, bots: [], workspaces: [], reports: [] },
      }),
      deleteReport: async () => ({
        ok: true,
        value: { enabled: true, bots: [], workspaces: [], reports: [] },
      }),
    }
    const mount: Promise<RemoteMount> = Promise.resolve({
      status: "mounted",
      remote: { botFeedback: remote } as unknown as BotCoreRemote,
    })
    const feed = createFeedbackFeed({ mount, generation: createStore<object | undefined>({}) })
    const off = feed.subscribe(() => {})
    await vi.waitFor(() => expect(handles).toHaveLength(1))
    handles[0]?.push({ enabled: true, bots: [], workspaces: [], reports: [] })
    await vi.waitFor(() =>
      expect(feed.getSnapshot()).toEqual({
        status: "ready",
        view: { enabled: true, bots: [], workspaces: [], reports: [] },
      }),
    )
    await expect(feed.report("fb-1")).resolves.toEqual(detail())
    await expect(feed.setEnabled("a", true)).rejects.toThrow("only the owner")
    await expect(feed.setWorkspaceEnabled("w1", true)).resolves.toMatchObject({ workspaces: [] })
    expect(calls).toEqual(["report fb-1", "enabled a true", "workspace w1 true"])
    off()
  })
})

describe("the feedback wording", () => {
  it("has every English key in Japanese", () => {
    expect(Object.keys(FEEDBACK_JA).sort()).toEqual(Object.keys(FEEDBACK_EN).sort())
  })
})

describe("FeedbackReport", () => {
  const actions = { changeStatus: vi.fn(), remove: vi.fn() }
  const draw = (report: FeedbackReportView, failure: string | null = null, copyable = true) =>
    renderToStaticMarkup(createElement(FeedbackReport, { t, report, actions, failure, copyable }))

  it("shows the bot's texts as plain text, never as markup", () => {
    const html = draw(
      detail({
        title: "<b>bold</b>",
        tried: "<script>alert(1)</script>",
        happened: "<img src=x onerror=alert(1)>",
        wanted: "[link](javascript:alert(1))",
      }),
    )
    expect(html).toContain("&lt;b&gt;bold&lt;/b&gt;")
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;")
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;")
    expect(html).toContain("[link](javascript:alert(1))")
    expect(html).not.toContain("<script")
    expect(html).not.toContain("<img")
    expect(html).not.toContain("<a ")
  })

  it("shows the facts, the later occurrences with their workarounds, and the model and versions", () => {
    const html = draw(detail())
    expect(html).toContain('data-dshb-feedback-model=""')
    expect(html).toContain("deepseek/deepseek-v4")
    expect(html).toContain("0.2.2-rc.5")
    expect(html).toContain(`data-dshb-feedback-occurrence="${Date.UTC(2026, 11, 1, 1, 40)}"`)
    expect(html).toContain("Again on the login page")
    expect(html).toContain("feedback.detail.workaroundOf(Typed it)")
    expect(html).toContain("feedback.detail.workaround")
    expect(html).toContain("Typed it with the desktop")
  })

  it("leaves out the workaround and the later occurrences a report does not have, and names a deleted bot", () => {
    const { workaround: _workaround, ...rest } = detail({
      recent: [],
      bot: { botId: "z", name: "Old", deleted: true },
    })
    const html = draw(rest)
    expect(html).not.toContain("feedback.detail.recent")
    expect(html).not.toContain(">feedback.detail.workaround<")
    expect(html).toContain("Old (feedback.deleted)")
  })

  it("offers the Markdown row only where the page can write to the clipboard", () => {
    vi.stubGlobal("navigator", { clipboard: { writeText: async () => {} } })
    try {
      expect(draw(detail())).toContain("feedback.detail.markdown")
      expect(draw(detail())).toContain('data-dshb-feedback-copy=""')
      expect(draw(detail(), null, false)).not.toContain("feedback.detail.markdown")
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it("shows a failed action", () => {
    expect(draw(detail(), "error.generic(no)")).toContain("error.generic(no)")
  })

  it("shows the report's id with a button that copies it, and keeps the id where the page cannot copy", () => {
    vi.stubGlobal("navigator", { clipboard: { writeText: async () => {} } })
    try {
      const html = draw(detail())
      expect(html).toMatch(/data-dshb-feedback-id="fb-1"[\s\S]*feedback\.detail\.id[\s\S]*fb-1/)
      expect(html).toContain('data-dshb-feedback-copy-id="fb-1"')
      expect(html).toContain("feedback.copyId")
    } finally {
      vi.unstubAllGlobals()
    }
    const plain = draw(detail(), null, false)
    expect(plain).toContain('data-dshb-feedback-id="fb-1"')
    expect(plain).not.toContain("data-dshb-feedback-copy-id")
  })
})

describe("FeedbackList", () => {
  const view: BotFeedbackView = {
    enabled: true,
    bots: [
      { botId: "a", name: "Mia", enabled: true, open: 1 },
      { botId: "b", name: "Nova", enabled: false, open: 0 },
    ],
    workspaces: [],
    reports: [summary("fb-1", { lastAt: Date.UTC(2026, 11, 1, 0, 0) })],
  }
  const draw = (shown: BotFeedbackView = view) =>
    renderToStaticMarkup(
      createElement(FeedbackList, {
        t,
        view: shown,
        filter: DEFAULT_FEEDBACK_FILTER,
        onFilter: () => {},
        onOpen: () => {},
        actions: { toggle: vi.fn(), toggleWorkspace: vi.fn() },
        failure: null,
        now: Date.UTC(2026, 11, 1, 3, 0),
      }),
    )

  it("says that nothing matches the filters, apart from having no feedback at all", () => {
    const drawWith = (shown: BotFeedbackView, filter: Parameters<typeof filterReports>[1]) =>
      renderToStaticMarkup(
        createElement(FeedbackList, {
          t,
          view: shown,
          filter,
          onFilter: () => {},
          onOpen: () => {},
          actions: { toggle: vi.fn(), toggleWorkspace: vi.fn() },
          failure: null,
          now: 0,
        }),
      )
    const filtered = drawWith(view, { bot: "all", status: "done", kind: "all" })
    expect(filtered).toContain("feedback.noMatch")
    expect(filtered).not.toContain("feedback.empty")
    const none = drawWith({ ...view, reports: [] }, DEFAULT_FEEDBACK_FILTER)
    expect(none).toContain("feedback.empty")
    expect(none).not.toContain("feedback.noMatch")
  })

  it("tells when a report was last seen relative to now", () => {
    expect(draw()).toContain("3 hours ago")
  })

  it("draws one switch per bot, on or off", () => {
    const html = draw()
    expect(html).toContain('data-dshb-feedback-bot="a"')
    expect(html).toMatch(/aria-checked="true"[^>]*aria-label="feedback.bot.toggle\(Mia\)"/)
    expect(html).toMatch(/aria-checked="false"[^>]*aria-label="feedback.bot.toggle\(Nova\)"/)
  })

  it("draws one switch per DSH Workspace with its path, and no group without Workspaces", () => {
    expect(draw()).not.toContain("feedback.workspaces")
    const html = draw({
      ...view,
      workspaces: [
        { workspaceId: "w1", title: "dsh-bots", path: "/src/dsh-bots", enabled: true },
        { workspaceId: "w2", title: "notes", path: "/src/notes", enabled: false },
      ],
    })
    expect(html).toContain("feedback.workspaces")
    expect(html).toContain('data-dshb-feedback-workspace="w1"')
    expect(html).toContain("/src/dsh-bots")
    expect(html).toMatch(
      /aria-checked="true"[^>]*aria-label="feedback.workspace.toggle\(dsh-bots\)"/,
    )
    expect(html).toMatch(/aria-checked="false"[^>]*aria-label="feedback.workspace.toggle\(notes\)"/)
  })

  it("puts a button that copies only the id beside each report, outside the button that opens it", () => {
    vi.stubGlobal("navigator", { clipboard: { writeText: async () => {} } })
    try {
      const html = draw()
      expect(html).toContain('data-dshb-feedback-copy-id="fb-1"')
      expect(html).toContain("feedback.copyId")
      const opener = /<button[^>]*class="dshb-ui-row-open"[\s\S]*?<\/button>/.exec(html)?.[0]
      expect(opener).toBeDefined()
      expect(opener).not.toContain("data-dshb-feedback-copy-id")
    } finally {
      vi.unstubAllGlobals()
    }
    expect(draw()).not.toContain("data-dshb-feedback-copy-id")
    expect(draw()).toContain("feedback.status.new")
  })
})

describe("the feedback actions", () => {
  const setup = (options: { confirm?: boolean; failing?: boolean } = {}) => {
    const calls: string[] = []
    const failures: (string | null)[] = []
    const result = async (call: string) => {
      calls.push(call)
      if (options.failing === true) throw new Error("only the owner")
      return { enabled: true, bots: [], workspaces: [], reports: [] }
    }
    const actions = feedbackActions({
      t,
      feedback: {
        setEnabled: (botId, enabled) => result(`enabled ${botId} ${enabled}`),
        setWorkspaceEnabled: (workspaceId, enabled) =>
          result(`workspace ${workspaceId} ${enabled}`),
        setStatus: (reportId, status) => result(`status ${reportId} ${status}`),
        deleteReport: (reportId) => result(`delete ${reportId}`),
      },
      confirm: async (request) => {
        calls.push(`confirm ${request.title} ${request.tone}`)
        return options.confirm ?? true
      },
      back: () => calls.push("back"),
      fail: (message) => failures.push(message),
    })
    return { actions, calls, failures }
  }

  it("turns a bot's feedback on and off through the Remote", async () => {
    const h = setup()
    await h.actions.toggle("a", true)
    await h.actions.toggle("b", false)
    expect(h.calls).toEqual(["enabled a true", "enabled b false"])
    expect(h.failures).toEqual([null, null])
  })

  it("turns a Workspace on and off through the Remote, and says why when the Host refuses", async () => {
    const h = setup()
    await h.actions.toggleWorkspace("w1", true)
    expect(h.calls).toEqual(["workspace w1 true"])
    const refused = setup({ failing: true })
    await refused.actions.toggleWorkspace("w1", false)
    expect(refused.failures).toEqual([null, "error.generic(only the owner)"])
  })

  it("changes a report's status, and says why when the Host refuses", async () => {
    const h = setup({ failing: true })
    await h.actions.changeStatus("fb-1", "done")
    expect(h.calls).toEqual(["status fb-1 done"])
    expect(h.failures).toEqual([null, "error.generic(only the owner)"])
  })

  it("deletes a report only after the owner confirms, then goes back to the list", async () => {
    const kept = setup({ confirm: false })
    await kept.actions.remove("fb-1")
    expect(kept.calls).toEqual(["confirm feedback.delete.title danger"])
    const gone = setup()
    await gone.actions.remove("fb-1")
    expect(gone.calls).toEqual(["confirm feedback.delete.title danger", "delete fb-1", "back"])
  })

  it("stays on the report when its deletion fails", async () => {
    const h = setup({ failing: true })
    await h.actions.remove("fb-1")
    expect(h.calls).toEqual(["confirm feedback.delete.title danger", "delete fb-1"])
    expect(h.failures.at(-1)).toBe("error.generic(only the owner)")
  })
})

describe("reading a report again", () => {
  it("keeps showing the report while it reads it again", () => {
    expect(startRefresh({ status: "ready", value: 1, refreshing: false })).toEqual({
      status: "ready",
      value: 1,
      refreshing: true,
    })
    expect(startRefresh({ status: "loading" })).toEqual({ status: "loading" })
    expect(startRefresh({ status: "failed", message: "no" })).toEqual({ status: "loading" })
  })

  it("reads again when the report's status or last time changes, and not once it is gone", () => {
    const view: BotFeedbackView = {
      enabled: true,
      bots: [],
      workspaces: [],
      reports: [summary("fb-1", { lastAt: 4 })],
    }
    expect(reportQueryKey(view, "fb-1")).toBe("fb-1:4:new")
    expect(
      reportQueryKey(
        { ...view, reports: [summary("fb-1", { lastAt: 4, status: "done" })] },
        "fb-1",
      ),
    ).toBe("fb-1:4:done")
    expect(
      reportQueryKey({ enabled: true, bots: [], workspaces: [], reports: [] }, "fb-1"),
    ).toBeNull()
  })
})

describe("the Feedback section of the dsh-bots settings", () => {
  const feedState = (state: FeedbackState) => {
    const store = value(state)
    return { feed: { getSnapshot: store.getSnapshot, subscribe: store.subscribe }, store }
  }
  const ready = (enabled: boolean): FeedbackState => ({
    status: "ready",
    view: { enabled, bots: [], workspaces: [], reports: [] },
  })
  const section = {
    id: "bot-core.feedback",
    order: 500,
    label: () => "Feedback",
    icon: () => null,
    component: () => null,
  }

  it("is listed only while the owner keeps the feature on", () => {
    const sections = createGlobalSettingsSections()
    const { feed, store } = feedState({ status: "loading" })
    const stop = followFeedbackSection(feed, sections, section)
    const ids = () => sections.getSnapshot().map((item) => item.id)
    expect(ids()).toEqual([])
    store.set(ready(true))
    expect(ids()).toEqual(["bot-core.feedback"])
    store.set(ready(true))
    expect(ids()).toEqual(["bot-core.feedback"])
    store.set(ready(false))
    expect(ids()).toEqual([])
    store.set(ready(true))
    store.set({ status: "failed", failure: { kind: "connection", message: "lost" } })
    expect(ids()).toEqual(["bot-core.feedback"])
    store.set({ status: "loading" })
    expect(ids()).toEqual(["bot-core.feedback"])
    stop()
    expect(ids()).toEqual([])
    store.set(ready(true))
    expect(ids()).toEqual([])
  })
})
