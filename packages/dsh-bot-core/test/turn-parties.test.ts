import { describe, expect, it } from "vitest"
import { workspaceAuthorityOf } from "../src/host/managed/authority"
import { settingsTurnOf } from "../src/host/settings/authority"
import {
  createTurnParties,
  inputPartyOf,
  outsiderOf,
  peerDerived,
  type TurnInput,
} from "../src/host/turns/parties"

const input = (kind: string, text = "x", extra: object = {}): TurnInput => ({
  content: [{ type: "text", text }],
  source: { kind, ...extra },
})

const event = (type: string, data: unknown) => ({ type, data })

describe("where an input comes from", () => {
  it("follows the table of the spec", () => {
    expect(inputPartyOf(input("user", "hi"))).toBe("owner")
    expect(inputPartyOf(input("user", "[Discord · DM · Ann (@ann, owner)]\nhi"))).toBe("owner")
    expect(inputPartyOf(input("user", "[Discord · DM · Bob (@bob)]\nhi"))).toBe("other")
    expect(inputPartyOf(input("user", "hi", { principal: { kind: "peer" } }))).toBe("other")
    expect(inputPartyOf(input("bot-connector-event"))).toBe("other")
    expect(inputPartyOf(input("bot-heartbeat"))).toBe("other")
    expect(inputPartyOf(input("bot-space"))).toBe("other")
    for (const kind of ["bot-peer", "bot-peer-session", "bot-peer-relay"]) {
      expect(inputPartyOf(input(kind))).toBe("peer")
    }
    for (const kind of [
      "bot-peer-status",
      "bot-session",
      "bot-schedule",
      "bot-connector",
      "bot-file",
      "bot-main",
      "bot-main-relay",
    ]) {
      expect(inputPartyOf(input(kind))).toBe("system")
    }
    for (const kind of ["runtime-context", "bot-notes", "bot-skills", "working-directory"]) {
      expect(inputPartyOf(input(kind))).toBeUndefined()
    }
  })

  it("reads a bot's principal by its route: the Main's own work or a peer's", () => {
    const bot = (via: string) => ({ principal: { kind: "dsh-bot", botId: "a", via } })
    expect(inputPartyOf(input("user", "hi", bot("main")))).toBe("system")
    expect(inputPartyOf(input("user", "hi", bot("peer")))).toBe("peer")
    expect(inputPartyOf(input("user", "hi", bot("owner")))).toBe("other")
    expect(inputPartyOf(input("user", "hi", { principal: { kind: "share-viewer" } }))).toBe("other")
  })

  it("reads a continuation by who asked for it, and one without a principal as no one's", () => {
    const bot = (via: string) => ({ principal: { kind: "dsh-bot", botId: "a", via } })
    const retry = (extra: object) => ({ content: [], source: { kind: "retry", ...extra } })
    expect(inputPartyOf(retry(bot("main")))).toBe("system")
    expect(inputPartyOf(retry(bot("peer")))).toBe("peer")
    expect(inputPartyOf(retry({ principal: { kind: "share-viewer" } }))).toBe("other")
    expect(inputPartyOf(retry({}))).toBeUndefined()
  })
})

describe("where an input from someone other than the owner comes from", () => {
  it("names the chat member, the notice and the DSH caller", () => {
    expect(outsiderOf(input("user", "[Discord · DM · Bob (@bob)]\nhi"))).toEqual({
      kind: "channel",
      from: "Discord · DM · Bob (@bob)",
    })
    expect(
      outsiderOf(input("bot-connector-event", "[event] …", { summary: "Mail from x\ny" })),
    ).toEqual({ kind: "notice", notice: "event", summary: "Mail from x y" })
    expect(outsiderOf(input("bot-heartbeat", "x", { summary: "Heartbeat" }))).toEqual({
      kind: "notice",
      notice: "heartbeat",
      summary: "Heartbeat",
    })
    expect(outsiderOf(input("bot-space", "x", { summary: "Visitor wrote" }))).toEqual({
      kind: "notice",
      notice: "space",
      summary: "Visitor wrote",
    })
    expect(outsiderOf(input("bot-peer", "x", { summary: "Message from Bee" }))).toEqual({
      kind: "notice",
      notice: "peer",
      summary: "Message from Bee",
    })
    expect(outsiderOf(input("bot-peer-session", "x"))).toEqual({ kind: "notice", notice: "peer" })
    expect(outsiderOf(input("bot-peer-relay", "x"))).toEqual({ kind: "peer-relay" })
    expect(
      outsiderOf(input("user", "hi", { principal: { kind: "dsh-bot", botId: "a", via: "peer" } })),
    ).toEqual({ kind: "peer-relay" })
    expect(outsiderOf(input("user", "hi", { principal: { kind: "share-viewer" } }))).toEqual({
      kind: "person",
      principal: "share-viewer",
    })
    expect(outsiderOf(input("user", "hi", { principal: "x" }))).toEqual({
      kind: "person",
      principal: "unknown",
    })
    expect(outsiderOf(input("user", "hi"))).toBeUndefined()
    expect(outsiderOf(input("user", "[Discord · DM · Ann (@ann, owner)]\nhi"))).toBeUndefined()
    expect(outsiderOf(input("bot-session"))).toBeUndefined()
    expect(
      outsiderOf(input("user", "hi", { principal: { kind: "dsh-bot", botId: "a", via: "main" } })),
    ).toBeUndefined()
  })
})

describe("the parties of a turn", () => {
  it("records the inputs and peer messages of the open turn and keeps the last one after it ends", () => {
    const parties = createTurnParties({
      tracked: (sessionId) => sessionId !== "other",
      relayOf: () => undefined,
      parentOf: () => undefined,
    })
    expect(peerDerived(parties.current("m"))).toBe(true)
    parties.sessionEvent("m", event("turn/start", { turn: 1 }))
    parties.sessionEvent("m", event("user/message", input("user", "hi")))
    parties.sessionEvent("m", event("user/message", input("runtime-context")))
    expect(parties.current("m")?.inputs).toEqual(["owner"])
    expect(peerDerived(parties.current("m"))).toBe(false)
    parties.sessionEvent(
      "m",
      event("user/message", input("bot-peer", "[peer] …", { peerMessages: ["p_1"] })),
    )
    parties.sessionEvent(
      "m",
      event(
        "user/message",
        input("bot-peer-session", "[session] …", { peerMessages: ["p_1", "p_2"] }),
      ),
    )
    expect(parties.current("m")).toEqual({
      turn: 1,
      open: true,
      carried: false,
      inputs: ["owner", "peer", "peer"],
      peerMessages: ["p_1", "p_2"],
      outsiders: [
        { kind: "notice", notice: "peer" },
        { kind: "notice", notice: "peer" },
      ],
    })
    parties.sessionEvent("m", event("turn/end", { turn: 1 }))
    expect(parties.current("m")).toBeUndefined()
    expect(parties.latest("m")?.peerMessages).toEqual(["p_1", "p_2"])
    parties.sessionEvent("other", event("turn/start", { turn: 1 }))
    expect(parties.latest("other")).toBeUndefined()
  })

  it("takes a peer relay's messages from the relays its request id names", () => {
    const relays = new Map([["req-1", ["p_1", "p_2"]]])
    const parties = createTurnParties({
      tracked: () => true,
      relayOf: (requestId) => relays.get(requestId),
      parentOf: () => undefined,
    })
    const bot = (via: string, rpcId: string) => ({
      rpcId,
      principal: { kind: "dsh-bot", botId: "a", via },
    })
    parties.sessionEvent("c", event("turn/start", { turn: 1 }))
    parties.sessionEvent("c", event("user/message", input("user", "do it", bot("peer", "req-1"))))
    parties.sessionEvent("c", event("user/message", input("user", "more", bot("peer", "req-9"))))
    parties.sessionEvent("c", event("user/message", input("user", "mine", bot("main", "req-1"))))
    parties.sessionEvent(
      "c",
      event("user/message", input("bot-peer-relay", "old", { peerMessages: ["p_0"] })),
    )
    expect(parties.current("c")).toEqual({
      turn: 1,
      open: true,
      carried: false,
      inputs: ["peer", "peer", "system", "peer"],
      peerMessages: ["p_1", "p_2", "p_0"],
      outsiders: [{ kind: "peer-relay" }, { kind: "peer-relay" }, { kind: "peer-relay" }],
    })
  })

  it("keeps the Workspace and bot_settings rules as they were, with peers added", () => {
    const parties = createTurnParties({
      tracked: () => true,
      relayOf: () => undefined,
      parentOf: () => undefined,
    })
    let sessions = 0
    const turnOf = (...inputs: TurnInput[]) => {
      sessions += 1
      const sessionId = `s${sessions}`
      parties.sessionEvent(sessionId, event("turn/start", { turn: 1 }))
      for (const each of inputs) parties.sessionEvent(sessionId, event("user/message", each))
      return parties.current(sessionId)
    }
    expect(workspaceAuthorityOf(undefined)).toEqual({ kind: "unseen" })
    expect(workspaceAuthorityOf(turnOf(input("user", "hi"), input("bot-session")))).toEqual({
      kind: "owner",
    })
    expect(
      workspaceAuthorityOf(turnOf(input("bot-connector-event", "x", { summary: "Mail" }))),
    ).toEqual({
      kind: "outsiders",
      turn: 1,
      outsiders: [{ kind: "notice", notice: "event", summary: "Mail" }],
    })
    expect(workspaceAuthorityOf(turnOf(input("user", "hi"), input("bot-peer")))).toEqual({
      kind: "outsiders",
      turn: 1,
      outsiders: [{ kind: "notice", notice: "peer" }],
    })
    expect(settingsTurnOf(turnOf(input("user", "hi")))).toEqual({
      startedBy: "owner",
      mixed: false,
    })
    expect(settingsTurnOf(turnOf(input("user", "hi"), input("bot-schedule")))).toEqual({
      startedBy: "owner",
      mixed: true,
    })
    expect(settingsTurnOf(turnOf(input("bot-peer")))?.startedBy).toBe("other")
    expect(settingsTurnOf(turnOf(input("runtime-context")))).toBeUndefined()
  })
  it("carries the last turn's parties into a turn that took in no one's input, such as a goal round or the owner's continuation", () => {
    const parties = createTurnParties({
      tracked: () => true,
      relayOf: () => undefined,
      parentOf: () => undefined,
    })
    parties.sessionEvent("s", event("turn/start", { turn: 1 }))
    parties.sessionEvent(
      "s",
      event("user/message", input("bot-peer", "x", { peerMessages: ["p_1"] })),
    )
    parties.sessionEvent("s", event("turn/end", { turn: 1 }))
    parties.sessionEvent("s", event("turn/start", { turn: 2 }))
    parties.sessionEvent("s", event("user/message", input("goal")))
    parties.sessionEvent("s", event("turn/end", { turn: 2 }))
    parties.sessionEvent("s", event("turn/start", { turn: 3 }))
    parties.sessionEvent("s", event("user/message", input("retry")))
    expect(parties.current("s")).toEqual({
      turn: 3,
      open: true,
      carried: true,
      inputs: ["peer"],
      peerMessages: ["p_1"],
      outsiders: [{ kind: "notice", notice: "peer" }],
    })
    expect(settingsTurnOf(parties.current("s"))).toBeUndefined()
    parties.sessionEvent("s", event("user/message", input("user", "hi")))
    expect(parties.current("s")).toMatchObject({ inputs: ["owner"], carried: false })
  })

  it("passes a parent's turn to its subagent's task, and a subagent's turn back with what it sends", () => {
    const parties = createTurnParties({
      tracked: () => true,
      relayOf: () => undefined,
      parentOf: (sessionId) => (sessionId.startsWith("child") ? "root" : undefined),
    })
    parties.sessionEvent("child-0", event("turn/start", { turn: 1 }))
    parties.sessionEvent("child-0", event("user/message", input("user", "task")))
    expect(parties.current("child-0")?.inputs).toEqual([])
    parties.sessionEvent("root", event("turn/start", { turn: 1 }))
    parties.sessionEvent(
      "root",
      event("user/message", input("user", "[Discord · DM · Bob (@bob)]\nx")),
    )
    parties.sessionEvent("child-1", event("turn/start", { turn: 1 }))
    parties.sessionEvent("child-1", event("user/message", input("user", "task")))
    expect(parties.current("child-1")?.inputs).toEqual(["other"])
    parties.sessionEvent("child-1", event("user/message", input("user", "more", { rpcId: "r" })))
    expect(parties.current("child-1")?.inputs).toEqual(["other", "owner"])
    parties.sessionEvent("root", event("turn/end", { turn: 1 }))
    parties.sessionEvent("root", event("turn/start", { turn: 2 }))
    parties.sessionEvent("root", event("user/message", input("user", "hi")))
    parties.sessionEvent(
      "root",
      event("user/message", input("agent-message", "x", { senderSessionId: "child-1" })),
    )
    parties.sessionEvent(
      "root",
      event("user/message", input("subagent-settled", "x", { senderSessionId: "gone" })),
    )
    expect(parties.current("root")).toMatchObject({
      inputs: ["owner", "other", "owner"],
      outsiders: [{ kind: "channel", from: "Discord · DM · Bob (@bob)" }],
    })
  })
})
