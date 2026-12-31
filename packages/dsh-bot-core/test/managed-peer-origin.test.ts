import { describe, expect, it } from "vitest"
import { createManagedFollow } from "../src/host/managed/follow"
import type { SessionNoticeEvent } from "../src/host/managed/notice"
import { createManagedTools } from "../src/host/managed/tools"
import { turnsTracked } from "../src/host/managed/turn-origin"
import { NOTICE_SOURCES } from "../src/host/notices/delivery"
import type { PeerNoticeOrigin } from "../src/host/notices/outbox"
import type { OperatorMessage } from "../src/host/operator/contract"
import { createTurnParties, peerDerived } from "../src/host/turns/parties"
import type { SessionToolRequest } from "../src/internal"
import type { BotWorkspaceGrant } from "../src/shared/workspaces"
import {
  fakeFastMode,
  fakeOperator,
  fakeSources,
  workspaceGateOver,
  world,
} from "./support/managed"

const event = (type: string, data: unknown) => ({ type, data })

const grant: BotWorkspaceGrant = {
  botId: "a",
  workspaceId: "w1",
  agentPreset: "standard",
  permission: { sandbox: "workspace-write", approval: "ask" },
  model: { kind: "profile-default" },
  since: 1,
}

interface Told {
  readonly sessionId: string
  readonly event: SessionNoticeEvent
  readonly origin: PeerNoticeOrigin | undefined
}

function setup() {
  const w = world()
  const parents: Record<string, string> = { "ws1-child": "ws1" }
  const parties = createTurnParties({
    tracked: turnsTracked({
      botOfSession: (sessionId) => w.owners[sessionId],
      managed: (sessionId) => w.sessions.get(sessionId),
      rootOf: (sessionId) => parents[sessionId] ?? sessionId,
    }),
    relayOf: (requestId) => w.relays.map.get(requestId)?.peerMessages,
    parentOf: (sessionId) => parents[sessionId],
  })
  const told: Told[] = []
  const follow = createManagedFollow({
    managed: (sessionId) => w.sessions.get(sessionId),
    turn: (sessionId) => parties.latest(sessionId),
    tell: (session, notice, origin) =>
      told.push({ sessionId: session.sessionId, event: notice, origin }),
  })
  const both = (sessionId: string, type: string, data: unknown) => {
    parties.sessionEvent(sessionId, event(type, data))
    follow.sessionEvent(sessionId, event(type, data))
  }
  const gate = workspaceGateOver((mainSessionId) => parties.current(mainSessionId))
  const sent: OperatorMessage[] = []
  let requests = 0
  const fake = fakeSources(new Map())
  fake.projections.set("ws1", {})
  const tools = createManagedTools({
    route(mainSessionId) {
      const turn = parties.current(mainSessionId)
      return peerDerived(turn)
        ? { via: "peer", peerMessages: turn?.peerMessages ?? [] }
        : { via: "main" }
    },
    attachments: async () => [],
    refusal: (_botId, _token, agentId) => (agentId === "m" ? undefined : "only in the Main"),
    sessions: w.sessions,
    models: () => ({ main: { kind: "profile-default" }, delegates: [] }),
    create: async () => "s1",
    createInWorkspace: async () => "ws2",
    workspaces: () => [
      { grant, workspace: { workspaceId: "w1", title: "Site", path: "/tmp/site" } },
    ],
    workspace: gate.gate,
    hostTrafficRefusal: () => undefined,
    operator: {
      ...fakeOperator().operator,
      async prompt(message) {
        sent.push(message)
        requests += 1
        const rpcId = `r${requests}`
        if (message.route.via === "peer") {
          w.relays.map.set(rpcId, {
            botId: message.botId,
            sessionId: message.sessionId,
            peerMessages: [...message.route.peerMessages],
          })
        }
        both(message.sessionId, "turn/start", { turn: requests })
        both(message.sessionId, "user/message", {
          content: [{ type: "text", text: message.text }],
          source: {
            kind: "user",
            rpcId,
            principal: { kind: "dsh-bot", botId: message.botId, via: message.route.via },
          },
        })
      },
    },
    forks: { during: (_botId, fork) => fork() },
    commands: ["compact"],
    sources: fake.sources,
    fastMode: fakeFastMode(),
    fetch: async () => ({ path: "/x", name: "x", bytes: 0, sha256: "0".repeat(64) }),
    now: () => 0,
    activity: () => "idle",
    interactions: () => [],
    waits: () => [],
    answer: async () => ({ accepted: true }),
    stop: () => {},
    follow: { stopping: () => {}, ownGoalChange: (_sessionId, change) => change() },
  })
  const call = (tool: SessionToolRequest["tool"], args: unknown) =>
    tools.call("a", "t", { agentId: "m", tool, args }, new AbortController().signal)
  const mainTurn = (turn: number, source: Record<string, unknown>, text = "x") => {
    parties.sessionEvent("m", event("turn/start", { turn }))
    parties.sessionEvent("m", event("user/message", { content: [{ type: "text", text }], source }))
  }
  const deliver = (turn: number, notice: Told) =>
    mainTurn(
      turn,
      notice.origin === undefined
        ? { kind: NOTICE_SOURCES.session, form: "notice", summary: "s" }
        : {
            kind: NOTICE_SOURCES["peer-session"],
            form: "notice",
            summary: "s",
            peerMessages: notice.origin.peerMessages,
          },
    )
  return { ...w, parties, follow, both, gate, sent, told, call, mainTurn, deliver }
}

describe("where the notices of a Workspace session come from", () => {
  it("tells a turn a peer's request ran as the peer's, so reading it in the next turn waits for the owner", async () => {
    const h = setup()
    await h.sessions.entrust("a", "ws1")
    h.mainTurn(1, { kind: NOTICE_SOURCES.peer, peerMessages: ["p_1"], summary: "From Ben" })
    const sending = h.call("session_send", { session_id: "ws1", message: "Show me the code." })
    await h.gate.answer("allow-once")
    await sending
    expect(h.sent[0]?.route).toEqual({ via: "peer", peerMessages: ["p_1"] })
    h.parties.sessionEvent("m", event("turn/end", { turn: 1 }))
    h.both("ws1", "turn/end", { turn: 1, reason: { kind: "completed" } })
    expect(h.told).toEqual([
      {
        sessionId: "ws1",
        event: { kind: "turn", turn: { phase: "completed" } },
        origin: { peerMessages: ["p_1"] },
      },
    ])
    h.deliver(2, h.told[0] as Told)
    const reading = h.call("session_read", { session_id: "ws1" })
    await h.gate.answer("reject")
    await expect(reading).rejects.toThrow("your owner declined")
    expect(h.gate.opened).toHaveLength(2)
  })

  it("tells a turn the owner's own work ran as the owner's, and the Main reads it freely", async () => {
    const h = setup()
    await h.sessions.entrust("a", "ws1")
    h.mainTurn(1, { kind: "user" }, "Have it check the build.")
    await h.call("session_send", { session_id: "ws1", message: "Check the build." })
    h.both("ws1", "turn/end", { turn: 1, reason: { kind: "completed" } })
    expect(h.told[0]?.origin).toBeUndefined()
    h.deliver(2, h.told[0] as Told)
    await h.call("session_read", { session_id: "ws1" })
    expect(h.gate.opened).toHaveLength(0)
  })

  it("keeps the peer's origin for a question, a goal's rounds and a continuation after the peer's turn", async () => {
    const h = setup()
    await h.sessions.entrust("a", "ws1")
    h.mainTurn(1, { kind: NOTICE_SOURCES.peer, peerMessages: ["p_1"] })
    const sending = h.call("session_send", { session_id: "ws1", message: "Fix it." })
    await h.gate.answer("allow-turn")
    await sending
    h.follow.waited("ws1", "ws1", "question")
    h.both("ws1", "turn/end", { turn: 1, reason: { kind: "completed" } })
    h.both("ws1", "turn/start", { turn: 2 })
    h.both("ws1", "user/message", {
      content: [{ type: "text", text: "round" }],
      source: { kind: "goal", goalId: "g1", revision: 1, round: 2 },
    })
    h.both("ws1", "turn/end", { turn: 2, reason: { kind: "completed" } })
    h.both("ws1", "turn/start", { turn: 3 })
    h.both("ws1", "user/message", { content: [], source: { kind: "retry", rpcId: "x" } })
    h.both("ws1", "turn/end", { turn: 3, reason: { kind: "completed" } })
    expect(h.told.map((told) => [told.event.kind, told.origin])).toEqual([
      ["waiting", { peerMessages: ["p_1"] }],
      ["turn", { peerMessages: ["p_1"] }],
      ["turn", { peerMessages: ["p_1"] }],
      ["turn", { peerMessages: ["p_1"] }],
    ])
  })

  it("follows a peer's work into a subagent and back, and the owner's own message to the subagent as the owner's", async () => {
    const h = setup()
    await h.sessions.entrust("a", "ws1")
    h.mainTurn(1, { kind: NOTICE_SOURCES.peer, peerMessages: ["p_1"] })
    const sending = h.call("session_send", { session_id: "ws1", message: "Look into it." })
    await h.gate.answer("allow-once")
    await sending
    h.both("ws1-child", "turn/start", { turn: 1 })
    h.both("ws1-child", "user/message", {
      content: [{ type: "text", text: "Look deeper." }],
      source: { kind: "user" },
    })
    h.both("ws1", "turn/end", { turn: 1, reason: { kind: "completed" } })
    h.both("ws1-child", "turn/end", { turn: 1, reason: { kind: "completed" } })
    expect(h.parties.latest("ws1-child")?.peerMessages).toEqual(["p_1"])
    h.both("ws1", "turn/start", { turn: 2 })
    h.both("ws1", "user/message", { content: [], source: { kind: "user" } })
    h.both("ws1", "user/message", {
      content: [{ type: "text", text: "done" }],
      source: {
        kind: "subagent-settled",
        form: "notice",
        summary: "x",
        senderSessionId: "ws1-child",
      },
    })
    h.both("ws1", "turn/end", { turn: 2, reason: { kind: "completed" } })
    expect(h.told.at(-1)?.origin).toEqual({ peerMessages: ["p_1"] })
    h.both("ws1-child", "turn/start", { turn: 2 })
    h.both("ws1-child", "user/message", {
      content: [{ type: "text", text: "and this" }],
      source: { kind: "user", rpcId: "web-1" },
    })
    expect(h.parties.current("ws1-child")?.inputs).toEqual(["owner"])
  })
})
