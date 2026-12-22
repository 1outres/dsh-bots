import { describe, expect, it } from "vitest"
import { DEFAULT_ASK_WAIT_MS } from "../src/connector-contract"
import type { BotConnector } from "../src/contract"
import { createConnectorApprovals } from "../src/host/connectors/approvals"
import { createConnectorsBackend } from "../src/host/connectors/backend"
import { createConnectorPanel } from "../src/host/connectors/panel"
import { connectorToolOffers, createConnectorToolSurface } from "../src/host/connectors/tools"
import { mainOnlyTools } from "../src/host/prompt/main-tools"
import { createSessionCaller, type SessionKindDeps } from "../src/host/prompt/session-kind"
import { CONNECTOR_SESSION_KINDS, CONNECTOR_SESSIONS } from "../src/shared/connectors"
import {
  BOT_SESSION_KINDS,
  type BotSessionKind,
  WORKING_SESSION_KINDS,
} from "../src/shared/sessions"
import { brokerSetup, mailConnector, settle } from "./connectors-support"

const signal = () => new AbortController().signal

const KINDS: Readonly<Record<string, BotSessionKind>> = {
  "main-1": "main",
  "web-1": "web",
  "task-1": "delegated",
  "run-1": "schedule",
  "sub-1": "subagent",
  "curator-1": "curator",
}

const records: SessionKindDeps = {
  isMain: (botId, sessionId) => botId === "b1" && sessionId === "main-1",
  isScheduleRun: (botId, sessionId) => botId === "b1" && sessionId === "run-1",
  isRecorded: (botId, sessionId) => botId === "b1" && ["web-1", "task-1"].includes(sessionId),
  reviewed: () => undefined,
  curating: (botId, sessionId) => botId === "b1" && sessionId === "curator-1",
  isStartedByMain: (botId, sessionId) => botId === "b1" && sessionId === "task-1",
}

const agentOf = (id: string) => ({
  id,
  session: {
    header: id === "sub-1" || id === "curator-1" ? { parentSession: "main-1" } : {},
  },
})

const caller = createSessionCaller({
  current: (botId, token) => botId === "b1" && token === "tok",
  agent: (agentId) => (agentId === "unknown" ? undefined : agentOf(agentId)),
  botOf: (agent) => (agent.id === "elsewhere" ? "b2" : "b1"),
  reviewing: (agentId) => agentId === "review-1",
  kind: {
    ...records,
    reviewed: (botId, sessionId) =>
      botId === "b1" && sessionId === "review-1" ? "main" : undefined,
  },
})

const calendar = (log: string[] = []): BotConnector => ({
  ...mailConnector(log),
  id: "cal",
  name: "Cal",
  subjects: ["bot"],
  sessions: "working",
})

async function sessionsSetup() {
  const setup = brokerSetup()
  const screen: BotConnector = {
    ...mailConnector(setup.log),
    id: "screen",
    name: "Screen",
    subjects: ["bot"],
    sessions: "bot",
  }
  for (const connector of [setup.connector, calendar(setup.log), screen]) {
    setup.catalog.register(connector)
    await setup.enable(connector, ["b1"])
  }
  await settle()
  const exists = (botId: string) => botId === "b1"
  const backend = createConnectorsBackend({
    ...setup,
    surface: createConnectorToolSurface(setup),
    panel: createConnectorPanel({ ...setup, exists }),
    exists,
    caller: (botId, token, agentId) => caller(botId, token, agentId, "a connector tool"),
  })
  return { ...setup, backend }
}

describe("the sessions a connector serves", () => {
  it("are the Main only, the working sessions, or every session of the bot", () => {
    expect(CONNECTOR_SESSIONS).toEqual(["main", "working", "bot"])
    expect(CONNECTOR_SESSION_KINDS).toEqual({
      main: ["main"],
      working: WORKING_SESSION_KINDS,
      bot: BOT_SESSION_KINDS,
    })
  })

  it("are found from bot-core's records, and an unrecorded session is refused instead of throwing", () => {
    for (const [agentId, kind] of Object.entries(KINDS)) {
      expect(caller("b1", "tok", agentId, "x")).toEqual({ kind, sessionId: agentId })
    }
    expect(caller("b1", "old", "main-1", "x")).toMatchObject({
      kind: "refused",
      reason: expect.stringContaining("no longer the registered one"),
    })
    expect(caller("b1", "tok", "review-1", "x")).toEqual({
      kind: "refused",
      reason: "a background skill review runs skill_manage only",
    })
    for (const agentId of ["stranger", "unknown", "elsewhere"]) {
      expect(caller("b1", "tok", agentId, "x")).toEqual({
        kind: "refused",
        reason: "x runs only in a session of this bot",
      })
    }
  })

  it("show a working connector's tools to the Main, Web, Main-started and schedule sessions, and keep main and bot as they were", async () => {
    const { backend } = await sessionsSetup()
    const seen = (name: string) =>
      Object.keys(KINDS).filter((agentId) => backend.toolAvailable("b1", "tok", agentId, name))
    expect(seen("mail_echo")).toEqual(["main-1"])
    expect(seen("cal_echo")).toEqual(["main-1", "web-1", "task-1", "run-1"])
    expect(seen("cal_send")).toEqual(["main-1", "web-1", "task-1", "run-1"])
    expect(seen("screen_echo")).toEqual(Object.keys(KINDS))
    expect(seen("connector_pending_list")).toEqual(["main-1"])
    expect(seen("connector_pending_cancel")).toEqual(["main-1"])
    expect(backend.toolAvailable("b1", "tok", "stranger", "screen_echo")).toBe(false)
    expect(backend.toolAvailable("b1", "old", "main-1", "screen_echo")).toBe(false)
  })

  it("refuse a call from a session they do not serve and run nothing", async () => {
    const { backend, log, ledger } = await sessionsSetup()
    await expect(
      backend.callTool(
        "b1",
        "tok",
        { agentId: "sub-1", name: "cal_echo", args: { text: "x" } },
        signal(),
      ),
    ).rejects.toThrow(
      "cal_echo works only in the bot's Main session, its Web sessions, the sessions its Main session starts and its separate schedule runs (not in subagents)",
    )
    await expect(
      backend.callTool(
        "b1",
        "tok",
        { agentId: "task-1", name: "mail_echo", args: { text: "x" } },
        signal(),
      ),
    ).rejects.toThrow(/mail_echo works only in the bot's Main session/)
    await expect(
      backend.callTool(
        "b1",
        "tok",
        { agentId: "stranger", name: "screen_echo", args: { text: "x" } },
        signal(),
      ),
    ).rejects.toThrow("a connector tool runs only in a session of this bot")
    expect(log).toEqual([])
    expect(ledger.list("b1")).toEqual([])
  })

  it("give a working connector with accounts its accounts tool in the same sessions", () => {
    const setup = brokerSetup()
    const connector: BotConnector = {
      ...calendar(),
      connections: { kind: "oauth", provider: "acme", scopes: ["cal"] },
    }
    setup.catalog.register(connector)
    return setup.enable(connector, ["b1"]).then(() => {
      const accounts = createConnectorToolSurface(setup)
        .tools("b1")
        .find((tool) => tool.name === "cal_accounts")
      expect(accounts?.sessions).toBe("working")
    })
  })
})

const SEND_WAIT_MS = 1_000

const waited = async (
  setup: Awaited<ReturnType<typeof sessionsSetup>>,
  agentId: string,
  name: string,
  args: Record<string, string>,
  waitMs = SEND_WAIT_MS,
) => {
  const reply = setup.backend.callTool("b1", "tok", { agentId, name, args }, signal())
  await setup.clock.advance(waitMs)
  return reply
}

describe("the Main's tools named from the connectors a bot sees", () => {
  it("name a main connector as a family and leave a working one out", async () => {
    const { backend: _backend, ...setup } = await sessionsSetup()
    const offers = connectorToolOffers(createConnectorToolSurface(setup).tools("b1"))
    expect(mainOnlyTools(offers, "main")).toEqual(["mail_*", "connector_pending_*"])
    expect(mainOnlyTools(offers, "delegated")).toEqual(["mail_*", "connector_pending_*"])
  })
})

describe("an Ask from a session the Main started", () => {
  it("waits for the owner's approval, tells the Main session, and runs once after the approval", async () => {
    const setup = await sessionsSetup()
    const { broker, ledger, log, notices, clock } = setup
    const reply = await waited(setup, "task-1", "cal_send", { to: "ann@example.com", body: "hi" })
    expect(reply.data).toMatchObject({ status: "awaiting-approval" })
    expect(reply.text).toContain("its result will reach your Main session later")
    expect(reply.text).toContain("Say in your result that it is waiting for the user's approval.")
    const [action] = ledger.list("b1")
    expect(action).toMatchObject({ connectorId: "cal", tool: "send", sessionId: "task-1" })
    await broker.recordDecision({
      botId: "b1",
      actionId: action?.id ?? "",
      decision: "approve",
      origin: { kind: "web" },
    })
    await clock.advance(10)
    expect(log).toEqual(["send ann@example.com approval"])
    expect(ledger.list("b1")[0]?.status.state).toBe("succeeded")
    expect(notices.map((entry) => [entry.botId, entry.notice.summary])).toEqual([
      ["b1", "cal_send approved and ran: Send this email?"],
    ])
  })

  it("asks first for an allowed tool too in a turn that took in a peer bot's message", async () => {
    const setup = await sessionsSetup()
    const { peerTurns, ledger, log } = setup
    peerTurns.set("task-1", { peerName: "Nova" })
    const reply = await waited(setup, "task-1", "cal_echo", { text: "hi" }, DEFAULT_ASK_WAIT_MS)
    expect(reply.data).toMatchObject({ status: "awaiting-approval" })
    expect(ledger.list("b1")[0]?.preview.fields).toContainEqual({
      label: "Peer request",
      value: "asked in a turn that took in a message from peer bot Nova",
    })
    expect(log).toEqual([])
  })

  it("keeps the Main's own wording, and has a Web session tell the user", async () => {
    const setup = await sessionsSetup()
    const main = await waited(setup, "main-1", "cal_send", { to: "ann@example.com", body: "hi" })
    expect(main.text).toContain("its result will reach you later")
    const web = await waited(setup, "web-1", "cal_send", { to: "bob@example.com", body: "hi" })
    expect(web.text).toContain("its result will reach your Main session later")
    expect(web.text).toContain("Tell the user that it is waiting for their approval.")
  })

  it("offers the owner the same approval as for a call from the Main", async () => {
    const setup = await sessionsSetup()
    const approvals = createConnectorApprovals({
      ...setup,
      exists: (botId) => botId === "b1",
      now: () => 0,
    })
    await waited(setup, "task-1", "cal_send", { to: "ann@example.com", body: "hi" })
    const [pending] = approvals.pending("b1")
    expect(pending).toMatchObject({ toolName: "cal_send", status: { state: "pending" } })
    expect(
      await approvals.fromWeb({ kind: "owner" }, "b1", pending?.id ?? "", "approve", "request-1"),
    ).toMatchObject({ accepted: true })
    await setup.clock.advance(10)
    expect(setup.log).toEqual(["send ann@example.com approval"])
  })

  it("refuses a call from a background skill review", async () => {
    const setup = await sessionsSetup()
    await expect(
      setup.backend.callTool(
        "b1",
        "tok",
        { agentId: "review-1", name: "cal_echo", args: { text: "x" } },
        signal(),
      ),
    ).rejects.toThrow("a background skill review runs skill_manage only")
    expect(setup.log).toEqual([])
  })
})
