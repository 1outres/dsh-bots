import {
  type AnyConnectorDefinition,
  connectorTools,
  defineConnector,
  type TargetKind,
  type TargetKindHandle,
  type TargetRef,
} from "@loutres/dsh-connectors/contract"
import { describe, expect, it } from "vitest"
import { createBotTargetKind } from "../src/host/target/kind"
import {
  BOT_SESSION_CLASSES,
  type SessionClassRecords,
  sessionClassOf,
  sessionClassOfSession,
} from "../src/host/target/sessions"
import { connectorHubFixture } from "./support/connector-hub"

const bot: TargetRef = { kind: "bot", id: "b1" }

function echoConnector(id: string, sessions: string): AnyConnectorDefinition {
  const { tool } = connectorTools<unknown, undefined>()
  return defineConnector({
    id,
    name: { en: id },
    description: { en: id },
    icon: { kind: "builtin", name: "tool" },
    sessions: { bot: sessions },
    tools: [
      tool({
        name: "echo",
        description: `Echo from ${id}.`,
        parameters: { text: { type: "string", required: true } },
        permission: { default: "allow" },
        preview: () => ({ title: "Echo", fields: [] }),
        execute: async (args) => ({ text: String(args.text) }),
      }),
    ],
  })
}

function testKind(list: readonly { kind: string; id: string; title: string }[]): TargetKind {
  return createBotTargetKind({
    targets: { list: () => list, subscribe: () => () => {} },
    capabilities: () => ({
      keys: [],
      open: () => {
        throw new Error("no capability")
      },
    }),
    environmentState: () => ({ ready: true, generation: "g1" }),
    admit: () => ({ admitted: true }),
    escalate: (request) => request.permission,
    broker: { submit: async () => ({ kind: "refused", reason: "not asked in this test" }) },
  })
}

async function setup() {
  const platform = await connectorHubFixture()
  for (const [id, sessions] of [
    ["calendar", "working"],
    ["desktop", "bot"],
  ] as const) {
    platform.hub.registerConnector(echoConnector(id, sessions))
  }
  const handle: TargetKindHandle = platform.hub.registerTargetKind(
    testKind([{ kind: "bot", id: "b1", title: "Bot" }]),
  )
  for (const connector of ["calendar", "desktop"]) {
    const added = await platform.hub.entries.add({
      source: { id: "catalog", input: { connector } },
      scope: { kind: "target", target: bot },
      base: { accounts: [], settings: {}, permissions: {} },
    })
    if (!added.ok) throw new Error(`could not add ${connector}: ${JSON.stringify(added.refusal)}`)
  }
  return { platform, handle, surface: handle.surface(bot) }
}

describe("the bot target kind's session classes", () => {
  it("nest main inside working and working inside all sessions", () => {
    expect(BOT_SESSION_CLASSES.map((session) => [session.id, session.within])).toEqual([
      ["main", ["working", "bot"]],
      ["working", ["bot"]],
      ["bot", undefined],
    ])
  })

  it("puts each session kind of the bot in its session class", () => {
    expect(sessionClassOf("main")).toBe("main")
    expect(sessionClassOf("web")).toBe("working")
    expect(sessionClassOf("delegated")).toBe("working")
    expect(sessionClassOf("schedule")).toBe("working")
    expect(sessionClassOf("subagent")).toBe("bot")
    expect(sessionClassOf("curator")).toBe("bot")
  })

  it("offers a working connector to the Main, a bot connector to every session", async () => {
    const { platform, surface } = await setup()
    try {
      const names = (sessionClass: string) => surface.tools(sessionClass).map((tool) => tool.name)
      expect(names("main")).toEqual(["calendar_echo", "desktop_echo"])
      expect(names("working")).toEqual(["calendar_echo", "desktop_echo"])
      expect(names("bot")).toEqual(["desktop_echo"])
    } finally {
      await platform.dispose()
    }
  })

  it("refuses the working connector in a subagent session and runs the bot connector", async () => {
    const { platform, surface } = await setup()
    try {
      const signal = new AbortController().signal
      const refused = await surface.call({
        sessionId: "sub-1",
        sessionClass: "bot",
        toolName: "calendar_echo",
        args: { text: "hi" },
        signal,
      })
      expect(refused).toMatchObject({ kind: "refused" })
      const ran = await surface.call({
        sessionId: "sub-1",
        sessionClass: "bot",
        toolName: "desktop_echo",
        args: { text: "hi" },
        signal,
      })
      expect(ran).toEqual({ kind: "result", result: { text: "hi" } })
    } finally {
      await platform.dispose()
    }
  })
})

describe("the session class of a bot session", () => {
  const records = (overrides: Partial<SessionClassRecords> = {}): SessionClassRecords => ({
    isMain: () => false,
    pastMain: () => false,
    isScheduleRun: () => false,
    botOfSession: () => undefined,
    ...overrides,
  })
  const neverLive = () => undefined

  it("classifies Main and working sessions from records without a live Agent", () => {
    const lookup = {
      records: records({
        isMain: (botId, sessionId) => botId === "b1" && sessionId === "main-1",
        pastMain: (sessionId) => sessionId === "old-main-1",
        isScheduleRun: (botId, sessionId) => botId === "b1" && sessionId === "run-1",
        botOfSession: (sessionId) =>
          sessionId === "old-main-1" || sessionId === "web-1" ? "b1" : undefined,
      }),
      liveKind: neverLive,
    }
    expect(sessionClassOfSession(lookup, "b1", "main-1")).toBe("main")
    expect(sessionClassOfSession(lookup, "b1", "old-main-1")).toBe("main")
    expect(sessionClassOfSession(lookup, "b1", "web-1")).toBe("working")
    expect(sessionClassOfSession(lookup, "b1", "run-1")).toBe("working")
    expect(sessionClassOfSession(lookup, "b1", "unknown-1")).toBeUndefined()
    expect(sessionClassOfSession(lookup, "b2", "main-1")).toBeUndefined()
  })

  it("classifies a live Agent session that has no record", () => {
    const lookupFor = (kind: "subagent" | "curator" | "web" | undefined) => ({
      records: records(),
      liveKind: () => kind,
    })
    expect(sessionClassOfSession(lookupFor("subagent"), "b1", "sub-1")).toBe("bot")
    expect(sessionClassOfSession(lookupFor("curator"), "b1", "sub-1")).toBe("bot")
    expect(sessionClassOfSession(lookupFor("web"), "b1", "sub-1")).toBe("working")
    expect(sessionClassOfSession(lookupFor(undefined), "b1", "sub-1")).toBeUndefined()
  })
})
