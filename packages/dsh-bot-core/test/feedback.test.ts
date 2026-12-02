import { describe, expect, it } from "vitest"
import type {
  FeedbackFeatureRecord,
  FeedbackReportRecord,
  FeedbackSettingsRecord,
  FeedbackWorkspaceRecord,
} from "../src/host/feedback/domain"
import { createFeedbackStore } from "../src/host/feedback/store"
import { createFeedbackTool, FeedbackToolError } from "../src/host/feedback/tool"
import { onlySkillManage } from "../src/host/skills/guard"
import { REVIEW_REFUSAL } from "../src/host/skills/texts"
import type { BotSessionKind } from "../src/internal"
import { report } from "./support/feedback"
import { memoryTable } from "./support/skills-fs"
import { writeQueue } from "./support/storage"

const KINDS: Readonly<Record<string, BotSessionKind>> = {
  main: "main",
  side: "web",
  task: "delegated",
  job: "schedule",
  helper: "subagent",
  tidy: "curator",
  other: "main",
  review: "main",
}

const ROUTE = { provider: "deepseek", model: "deepseek-v4" }

const FULL = {
  action: "report",
  kind: "bug",
  title: "browser_fill_credential refuses a form in an iframe",
  tried: "Sign in to the bank",
  happened: "The tool said the field is not found",
  workaround: "Typed with the desktop tools",
  wanted: "Fill fields inside iframes",
  tools: ["browser_fill_credential", "browser_fill_credential"],
  connectors: ["browser"],
}

function setup(options: { enabled?: readonly string[] } = {}) {
  const feedbackReports = memoryTable<FeedbackReportRecord>()
  const store = createFeedbackStore({
    queue: writeQueue(),
    feedbackReports,
    feedbackSettings: memoryTable<FeedbackSettingsRecord>(),
    feedbackFeature: memoryTable<FeedbackFeatureRecord>(),
    feedbackWorkspaces: memoryTable<FeedbackWorkspaceRecord>(),
  })
  let clock = 1000
  let ids = 0
  const kinds: string[] = []
  const tool = createFeedbackTool({
    sealed: (botId, token) => token === `t-${botId}`,
    kind: (botId, agentId) => {
      kinds.push(agentId)
      if (agentId === "unrecorded") throw new Error(`session "${agentId}" is not recorded`)
      return agentId === "other"
        ? botId === "b"
          ? "main"
          : undefined
        : botId === "a"
          ? KINDS[agentId]
          : undefined
    },
    route: () => ROUTE,
    botName: (botId) => (botId === "a" ? "Mia" : botId === "b" ? "Nova" : undefined),
    connector: (connectorId) => connectorId === "browser" || connectorId === "gmail",
    store,
    version: "0.4.2",
    dshVersion: "0.2.2-rc.5",
    newId: () => `fb-${++ids}`,
    now: () => ++clock,
  })
  const enable = async () => {
    await store.setFeatureEnabled(true)
    for (const botId of options.enabled ?? ["a"]) await store.setEnabled(botId, true)
  }
  const call = (args: unknown, agentId = "main", botId = "a") =>
    tool.call(botId, `t-${botId}`, { agentId, args }).then((answer) => answer.text)
  return { tool, store, feedbackReports, enable, call, kinds }
}

describe("who may send feedback", () => {
  it("offers the tool to a bot that is on, in its Main, Web, delegated and schedule sessions only", async () => {
    const h = setup()
    expect(h.tool.available("a", "t-a", "main")).toBe(false)
    await h.enable()
    for (const agentId of ["main", "side", "task", "job"]) {
      expect(h.tool.available("a", "t-a", agentId), agentId).toBe(true)
    }
    for (const agentId of ["helper", "tidy", "ghost"]) {
      expect(h.tool.available("a", "t-a", agentId), agentId).toBe(false)
    }
    expect(h.tool.available("a", "forged", "main")).toBe(false)
  })

  it("says no, without throwing, for a session bot-core has not recorded, so the step still runs", async () => {
    const h = setup()
    await h.enable()
    expect(h.tool.available("a", "t-a", "unrecorded")).toBe(false)
  })

  it("is off for every bot while the owner keeps the feature off for the Host, and back once it is on", async () => {
    const h = setup()
    await h.enable()
    await h.store.setFeatureEnabled(false)
    expect(h.tool.available("a", "t-a", "main")).toBe(false)
    expect(h.kinds).toEqual([])
    await expect(h.call(FULL)).rejects.toThrow("feedback is not available in this session")
    expect(h.store.reports()).toEqual([])
    await h.store.setFeatureEnabled(true)
    expect(h.tool.available("a", "t-a", "main")).toBe(true)
    await expect(h.call(FULL)).resolves.toContain("Sent feedback")
  })

  it("refuses a report when the owner turns the feature off while the call waits its turn", async () => {
    const h = setup()
    await h.enable()
    const first = h.call(FULL)
    const second = h.call(FULL)
    const off = h.store.setFeatureEnabled(false)
    await first
    await off
    await expect(second).rejects.toThrow("feedback is not available in this session")
    expect(h.store.reports()).toHaveLength(1)
  })

  it("does not look up the session of a bot that is off", () => {
    const h = setup()
    expect(h.tool.available("a", "t-a", "main")).toBe(false)
    expect(h.kinds).toEqual([])
  })

  it("is offered to a background skill review of a Main, whose guard refuses the call", async () => {
    const h = setup()
    await h.enable()
    expect(h.tool.available("a", "t-a", "review")).toBe(true)
    expect(onlySkillManage(REVIEW_REFUSAL)({ name: "feedback" })).toBe(REVIEW_REFUSAL)
    expect(onlySkillManage(REVIEW_REFUSAL)({ name: "skill_manage" })).toBeUndefined()
  })

  it("refuses a call where the tool is not offered, and stores nothing", async () => {
    const h = setup()
    await expect(h.call(FULL)).rejects.toThrow("feedback is not available in this session")
    await h.enable()
    await expect(h.call(FULL, "helper")).rejects.toThrow(
      "feedback is not available in this session",
    )
    await expect(h.call(FULL, "tidy")).rejects.toBeInstanceOf(FeedbackToolError)
    await h.store.setEnabled("a", false)
    await expect(h.call(FULL)).rejects.toThrow("feedback is not available in this session")
    expect(h.store.reports()).toEqual([])
  })

  it("refuses an Agent that is not the bot's or a token the bot-core did not seal", async () => {
    const h = setup()
    await h.enable()
    await expect(h.tool.call("a", "forged", { agentId: "main", args: FULL })).rejects.toThrow(
      "was not registered by this bot-core",
    )
    await expect(h.call(FULL, "ghost")).rejects.toThrow('does not run a session of bot "a"')
  })
})

describe("feedback action=report", () => {
  it("stores what the bot gave with the bot, session, versions, model, time and id it did not give", async () => {
    const h = setup()
    await h.enable()
    const text = await h.call({ ...FULL, botId: "z", sessionId: "forged", version: "9" }, "job")
    expect(text).toBe(
      "Sent feedback fb-1. If the same thing happens again, use action=append with this id instead of a new report.",
    )
    expect(h.store.get("fb-1")).toEqual({
      id: "fb-1",
      botId: "a",
      botName: "Mia",
      kind: "bug",
      status: "new",
      title: FULL.title,
      tried: FULL.tried,
      happened: FULL.happened,
      workaround: FULL.workaround,
      wanted: FULL.wanted,
      tools: ["browser_fill_credential"],
      connectors: ["browser"],
      origin: {
        sessionId: "job",
        sessionKind: "schedule",
        version: "0.4.2",
        dshVersion: "0.2.2-rc.5",
        model: ROUTE,
      },
      createdAt: 1001,
      lastAt: 1001,
      occurrences: 1,
      recent: [],
    })
  })

  it("trims the texts, writes line ends as LF and leaves out an empty workaround and names", async () => {
    const h = setup()
    await h.enable()
    await h.call({
      action: "report",
      kind: "idea",
      title: "  Share a tab  ",
      tried: " line one\r\nline two ",
      happened: "x",
      workaround: "   ",
      wanted: "y",
    })
    const stored = h.store.get("fb-1") as FeedbackReportRecord
    expect(stored.title).toBe("Share a tab")
    expect(stored.tried).toBe("line one\nline two")
    expect(stored.workaround).toBeUndefined()
    expect(stored.tools).toEqual([])
    expect(stored.connectors).toEqual([])
  })

  it.each([
    [{ kind: "rant" }, "kind must be one of bug, missing, friction, idea"],
    [{ title: "" }, "title must not be empty"],
    [{ title: "two\nlines" }, "title must be one line"],
    [{ title: "t".repeat(121) }, "title is longer than 120 characters"],
    [{ tried: "" }, "tried must not be empty"],
    [{ happened: "h".repeat(2001) }, "happened is longer than 2000 characters"],
    [{ wanted: undefined }, "wanted must not be empty"],
    [{ workaround: "w".repeat(2001) }, "workaround is longer than 2000 characters"],
    [{ tools: "bash" }, "tools must be a list of tool names"],
    [{ tools: ["has space"] }, 'tools has a name that is not a tool name: "has space"'],
    [
      { tools: Array.from({ length: 11 }, (_, index) => `tool_${index}`) },
      "tools lists more than 10 names",
    ],
    [{ connectors: ["slack"] }, 'connectors has an id that is not an installed connector: "slack"'],
  ])("refuses %o and stores nothing", async (change, message) => {
    const h = setup()
    await h.enable()
    await expect(h.call({ ...FULL, ...change })).rejects.toThrow(message)
    expect(h.store.reports()).toEqual([])
  })

  it("counts characters, not UTF-16 units", async () => {
    const h = setup()
    await h.enable()
    await h.call({ ...FULL, title: "😀".repeat(120) })
    expect(h.store.get("fb-1")?.title).toBe("😀".repeat(120))
  })

  it("refuses a 51st open report of a bot, until one is closed", async () => {
    const h = setup()
    await h.enable()
    for (let index = 0; index < 50; index += 1) {
      await h.store.add(
        report(`old-${index}`, { origin: { ...report("x").origin, sessionId: "elsewhere" } }),
      )
    }
    await h.store.add(report("b-1", { botId: "b" }))
    await expect(h.call(FULL)).rejects.toThrow(
      "you already have 50 open reports; append to one of them, or wait until your owner closes some",
    )
    await h.store.setStatus("old-0", "done", 5)
    await expect(h.call(FULL)).resolves.toContain("Sent feedback")
  })

  it("refuses a sixth new report from one session, and takes it from another", async () => {
    const h = setup()
    await h.enable()
    for (let index = 0; index < 5; index += 1) await h.call(FULL)
    await expect(h.call(FULL)).rejects.toThrow(
      "this session already sent 5 new reports; append to an existing one if it fits",
    )
    await expect(h.call(FULL, "side")).resolves.toContain("Sent feedback")
  })

  it("keeps a bot's calls in order, so two reports at once cannot pass the limit", async () => {
    const h = setup()
    await h.enable()
    for (let index = 0; index < 4; index += 1) await h.call(FULL)
    const both = await Promise.allSettled([h.call(FULL), h.call(FULL)])
    expect(both.map((result) => result.status)).toEqual(["fulfilled", "rejected"])
    expect(h.store.reports()).toHaveLength(5)
  })
})

describe("feedback action=append", () => {
  it("adds one more occurrence with its session, versions, model and time", async () => {
    const h = setup()
    await h.enable()
    await h.call(FULL)
    const text = await h.call(
      { action: "append", id: "fb-1", happened: " again ", workaround: "same" },
      "side",
    )
    expect(text).toBe("Added to fb-1 (now 2 times).")
    expect(h.store.get("fb-1")).toMatchObject({
      occurrences: 2,
      lastAt: 1002,
      recent: [
        {
          at: 1002,
          sessionId: "side",
          sessionKind: "web",
          version: "0.4.2",
          dshVersion: "0.2.2-rc.5",
          model: ROUTE,
          happened: "again",
          workaround: "same",
        },
      ],
    })
  })

  it("refuses a fourth append to one report from one session", async () => {
    const h = setup()
    await h.enable()
    await h.call(FULL)
    for (let index = 0; index < 3; index += 1) {
      await h.call({ action: "append", id: "fb-1", happened: "again" })
    }
    await expect(h.call({ action: "append", id: "fb-1", happened: "again" })).rejects.toThrow(
      'this session already added to "fb-1" 3 times; there is no need to add more',
    )
    await expect(h.call({ action: "append", id: "fb-1", happened: "again" }, "job")).resolves.toBe(
      "Added to fb-1 (now 5 times).",
    )
  })

  it("answers that a report closed after three appends from a session is not open, not that it was added to", async () => {
    const h = setup()
    await h.enable()
    await h.call(FULL)
    for (let index = 0; index < 3; index += 1) {
      await h.call({ action: "append", id: "fb-1", happened: "again" })
    }
    await h.store.setStatus("fb-1", "done", 1)
    await expect(h.call({ action: "append", id: "fb-1", happened: "again" })).rejects.toThrow(
      'there is no open feedback "fb-1" of yours',
    )
  })

  it("counts a session's appends within the latest ten occurrences", async () => {
    const h = setup()
    await h.enable()
    await h.call(FULL)
    for (let index = 0; index < 3; index += 1) {
      await h.call({ action: "append", id: "fb-1", happened: "again" })
    }
    for (const agentId of ["side", "task", "job"]) {
      for (let index = 0; index < 3; index += 1) {
        await h.call({ action: "append", id: "fb-1", happened: "again" }, agentId)
      }
    }
    await h.call({ action: "append", id: "fb-1", happened: "again" }, "review")
    await expect(h.call({ action: "append", id: "fb-1", happened: "again" })).resolves.toBe(
      "Added to fb-1 (now 15 times).",
    )
  })

  it("answers the same for another bot's report, a closed one and an unknown id", async () => {
    const h = setup({ enabled: ["a", "b"] })
    await h.enable()
    await h.call(FULL, "other", "b")
    await h.call(FULL)
    await h.store.setStatus("fb-2", "done", 1)
    for (const id of ["fb-1", "fb-2", "fb-9"]) {
      await expect(h.call({ action: "append", id, happened: "again" })).rejects.toThrow(
        `there is no open feedback "${id}" of yours; call action=list, or send a new report`,
      )
    }
  })

  it("needs an id and what happened", async () => {
    const h = setup()
    await h.enable()
    await expect(h.call({ action: "append", happened: "x" })).rejects.toThrow(
      "append needs the id of one of your open reports",
    )
    await expect(h.call({ action: "append", id: "fb-1" })).rejects.toThrow(
      "happened must not be empty",
    )
  })
})

describe("feedback action=list", () => {
  it("lists the bot's open reports, newest first, without their texts", async () => {
    const h = setup({ enabled: ["a", "b"] })
    await h.enable()
    await h.store.add(
      report("fb-old", {
        kind: "idea",
        title: "Share a tab",
        status: "acknowledged",
        lastAt: Date.UTC(2026, 10, 30),
      }),
    )
    await h.store.add(report("fb-new", { occurrences: 3, lastAt: Date.UTC(2026, 11, 1) }))
    await h.store.add(report("fb-done", { status: "done", statusAt: 1 }))
    await h.store.add(report("fb-b", { botId: "b" }))
    const text = await h.call({ action: "list" })
    expect(text).toBe(
      [
        "Your open feedback (newest first):",
        "- fb-new [bug, new] Report fb-new (3 times, last 2026-12-01)",
        "- fb-old [idea, acknowledged by your owner] Share a tab (1 time, last 2026-11-30)",
      ].join("\n"),
    )
    expect(text).not.toContain("Fill a login form")
  })

  it("says so when there is none", async () => {
    const h = setup()
    await h.enable()
    expect(await h.call({ action: "list" })).toBe("You have no open feedback.")
  })

  it("refuses an unknown action", async () => {
    const h = setup()
    await h.enable()
    await expect(h.call({ action: "delete" })).rejects.toThrow(
      "action must be one of list, report, append",
    )
  })
})
