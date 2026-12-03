import { describe, expect, it } from "vitest"
import { SESSION_TOOL_OFFERS } from "../src/host/managed/tools"
import { PEER_TOOL_OFFERS } from "../src/host/peers/send"
import { mainOnlyTools } from "../src/host/prompt/main-tools"
import { BOT_MAIN_TOOLS_CONTEXT } from "../src/host/prompt/sections"
import { MANAGED_SESSIONS } from "../src/host/prompt/texts"
import { SCHEDULE_TOOL_OFFERS } from "../src/host/schedule/tools"
import { SPACE_TOOL_OFFERS } from "../src/host/spaces/texts"
import type { BotPromptFacts, BotToolOffer } from "../src/internal"
import { MODE_RULE } from "../src/plugins/schedule"
import { SESSION_TOOLS } from "../src/plugins/sessions"
import { BOT_SESSION_KINDS, WORKING_SESSION_KINDS } from "../src/shared/sessions"

const offer = (
  family: string,
  name: string,
  sessions: readonly (typeof BOT_SESSION_KINDS)[number][],
): BotToolOffer => ({ family, name, sessions })

const OFFERS: readonly BotToolOffer[] = [
  ...SESSION_TOOL_OFFERS,
  ...PEER_TOOL_OFFERS,
  ...SCHEDULE_TOOL_OFFERS,
  offer("bot_settings", "bot_settings", ["main", "web"]),
  ...SPACE_TOOL_OFFERS,
  offer("gmail", "gmail_search", ["main"]),
  offer("gmail", "gmail_send", ["main"]),
  offer("gmail", "gmail_accounts", ["main"]),
  offer("gcal", "gcal_list_events", WORKING_SESSION_KINDS),
  offer("gcal", "gcal_accounts", WORKING_SESSION_KINDS),
  offer("gcal", "gcal_events_list", ["main"]),
  offer("gcal", "gcal_events_ack", ["main"]),
  offer("browser", "browser_click", BOT_SESSION_KINDS),
  offer("connector_pending", "connector_pending_list", ["main"]),
  offer("connector_pending", "connector_pending_cancel", ["main"]),
]

describe("the tools only the Main session has", () => {
  it("are declared with the sessions each tool is offered to", () => {
    expect(SESSION_TOOL_OFFERS.every((entry) => entry.sessions.join() === "main")).toBe(true)
    expect(PEER_TOOL_OFFERS).toEqual([{ family: "peer", name: "peer_send", sessions: ["main"] }])
    expect(SCHEDULE_TOOL_OFFERS).toEqual([
      { family: "schedule", name: "schedule", sessions: ["main", "schedule"] },
      { family: "schedule", name: "schedule_result", sessions: ["schedule"] },
    ])
    expect(
      SPACE_TOOL_OFFERS.filter((entry) => !entry.sessions.includes("delegated")).map(
        (entry) => entry.name,
      ),
    ).toEqual(["space_delete", "space_link", "space_visibility", "space_visitor_writes"])
  })

  it("are, for the Main, the tools a Main-started session or a separate run lacks, a whole family as one name", () => {
    expect(mainOnlyTools(OFFERS, "main")).toEqual([
      "session_*",
      "peer_send",
      "schedule",
      "bot_settings",
      "space_delete",
      "space_link",
      "space_visibility",
      "space_visitor_writes",
      "gmail_*",
      "gcal_events_list",
      "gcal_events_ack",
      "connector_pending_*",
    ])
  })

  it("are, for a Main-started session and a separate run, the Main's tools that session lacks", () => {
    expect(mainOnlyTools(OFFERS, "delegated")).toEqual(mainOnlyTools(OFFERS, "main"))
    expect(mainOnlyTools(OFFERS, "schedule")).toEqual(
      mainOnlyTools(OFFERS, "main").filter((name) => name !== "schedule"),
    )
  })

  it("are nothing for the other sessions", () => {
    for (const session of ["web", "subagent", "curator"] as const) {
      expect(mainOnlyTools(OFFERS, session)).toEqual([])
    }
  })
})

describe("the tools that hand work to other sessions", () => {
  it("say that the Main's own tools do not work there", () => {
    const sentence =
      "the tools only your Main session has (your context lists them) do not work there"
    expect(SESSION_TOOLS.session_start.description).toContain(
      "The tools only your Main session has (your context lists them) do not work there.",
    )
    expect(MODE_RULE).toContain(sentence)
  })
})

describe("the guidance about files a session only saved", () => {
  const instruction = SESSION_TOOLS.session_start.parameters.instruction as {
    description: string
  }

  it("tells the Main to ask the session to present them, to fetch them by their presented id", () => {
    expect(SESSION_TOOLS.session_fetch.description).toContain(
      "for a file the session only saved (such as a screenshot or a report), ask it to present the file, then fetch it by its presented-… id",
    )
    expect(instruction.description).toContain(
      "If you want files back from it (such as screenshots or reports), tell it to present them: you can fetch only the files it presents or attaches.",
    )
  })

  it("says the same in the Main's prompt", () => {
    expect(MANAGED_SESSIONS).toContain(
      "(a file it only saved on its machine cannot be fetched, so tell it to present the files you want back)",
    )
  })
})

describe("the context bot:main-tools", () => {
  const facts = (session: BotPromptFacts["session"], mainTools: readonly string[]) =>
    ({ session, mainTools }) as BotPromptFacts

  it("tells the Main to do that work itself", () => {
    expect(BOT_MAIN_TOOLS_CONTEXT.text(facts("main", ["session_*", "gmail_*"]))).toBe(
      [
        "Tools only in your Main session: session_*, gmail_*",
        "Sessions you start with session_start and separate schedule runs do not have them. Do work that needs them here yourself instead of handing it to those sessions.",
      ].join("\n"),
    )
  })

  it("tells a Main-started session and a separate run to hand that part back", () => {
    expect(BOT_MAIN_TOOLS_CONTEXT.text(facts("delegated", ["gmail_*"]))).toBe(
      [
        "Tools only in your Main session: gmail_*",
        "This session does not have them. When the task needs one, do what you can, then end your reply with what you did and what your Main session should do with them.",
      ].join("\n"),
    )
    expect(BOT_MAIN_TOOLS_CONTEXT.text(facts("schedule", ["gmail_*"]))).toBe(
      [
        "Tools only in your Main session: gmail_*",
        "This session does not have them. When the job needs one, do what you can, then say in schedule_result what you did and what your Main session should do with them.",
      ].join("\n"),
    )
  })

  it("says nothing in other sessions or when no tool is the Main's alone", () => {
    for (const session of ["web", "subagent", "curator"] as const) {
      expect(BOT_MAIN_TOOLS_CONTEXT.text(facts(session, ["gmail_*"]))).toBe("")
    }
    expect(BOT_MAIN_TOOLS_CONTEXT.text(facts("delegated", []))).toBe("")
  })
})
