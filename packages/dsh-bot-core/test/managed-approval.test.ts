import { describe, expect, it } from "vitest"
import { createInteractionBoard } from "../src/host/interactions/board"
import { createOwnerApprovals } from "../src/host/interactions/owner-approval"
import {
  createWorkspaceGate,
  WORKSPACE_APPROVAL_SUBJECT,
  type WorkspaceEntry,
} from "../src/host/managed/approval"
import { createApprovedTurns } from "../src/host/managed/approved-turns"
import { UNSEEN_TURN } from "../src/host/managed/authority"
import type { PartyTurn } from "../src/host/turns/parties"
import type { BotApprovalInteraction } from "../src/shared/interactions"
import type { BotManagedSession } from "../src/shared/managed-sessions"

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

function boardOf() {
  const opened: { place: unknown; interaction: BotApprovalInteraction }[] = []
  let next = 0
  const board = createInteractionBoard({
    newId: () => `i${++next}`,
    publish: () => {},
    answered: () => {},
    opened: (place, interaction) => {
      if (interaction.kind === "approval") opened.push({ place, interaction })
    },
  })
  return { board, opened }
}

const MAIN = { kind: "main", botId: "a" } as const

describe("an owner approval that offers this turn", () => {
  const approvalsOf = (allowTurn: boolean) => {
    const { board, opened } = boardOf()
    const approvals = createOwnerApprovals({
      board,
      channelName: () => undefined,
      kind: {
        subject: "s",
        allowLabel: { en: "Allow once" },
        ownerOnly: "owner only",
        allowTurn,
      },
    })
    const ask = () =>
      approvals.ask({
        place: { botId: "a", sessionId: "m", main: true },
        question: { en: "q" },
        detail: { en: "d" },
        signal: new AbortController().signal,
      })
    return { board, opened, ask }
  }

  it("shows the turn's button only when the kind offers it, and says which was pressed", async () => {
    const plain = approvalsOf(false)
    const once = plain.ask()
    await settle()
    expect(plain.opened[0]?.interaction.actions).toEqual(["allow-once", "reject"])
    expect(
      await plain.board.answer(
        MAIN,
        "i1",
        { kind: "approval", action: "allow-turn" },
        { via: "web" },
      ),
    ).toMatchObject({ accepted: false })
    await plain.board.answer(MAIN, "i1", { kind: "approval", action: "allow-once" }, { via: "web" })
    expect(await once).toEqual({ kind: "approved", by: { kind: "web" }, scope: "once" })

    const turned = approvalsOf(true)
    const turn = turned.ask()
    await settle()
    expect(turned.opened[0]?.interaction.actions).toEqual(["allow-once", "allow-turn", "reject"])
    expect(
      await turned.board.answer(
        MAIN,
        "i1",
        { kind: "approval", action: "allow-turn" },
        { via: "main" },
      ),
    ).toMatchObject({ accepted: false, message: "owner only" })
    await turned.board.answer(
      MAIN,
      "i1",
      { kind: "approval", action: "allow-turn" },
      { via: "web" },
    )
    expect(await turn).toEqual({ kind: "approved", by: { kind: "web" }, scope: "turn" })
  })
})

describe("the approved turns of a bot", () => {
  it("holds an approval while its call runs and a turn's approval until the turn ends", () => {
    const approved = createApprovedTurns()
    let changes = 0
    approved.subscribe(() => {
      changes += 1
    })
    expect(approved.approved("a")).toBe(false)
    const release = approved.hold("a")
    const again = approved.hold("a")
    expect(approved.approved("a")).toBe(true)
    release()
    release()
    expect(approved.approved("a")).toBe(true)
    again()
    expect(approved.approved("a")).toBe(false)
    expect(changes).toBe(2)
    approved.grant("a", "m", 3)
    expect(approved.granted("m", 3)).toBe(true)
    expect(approved.granted("m", 4)).toBe(false)
    expect(approved.approved("a")).toBe(true)
    expect(approved.approved("b")).toBe(false)
    approved.ended("other")
    expect(changes).toBe(3)
    approved.ended("m")
    expect(approved.granted("m", 3)).toBe(false)
    expect(approved.approved("a")).toBe(false)
    expect(changes).toBe(4)
  })
})

describe("the gate of Workspace sessions", () => {
  const session: BotManagedSession = {
    botId: "a",
    sessionId: "ws1",
    target: { kind: "workspace", workspaceId: "w1" },
    answerer: "owner",
    origin: "main",
    since: 1,
    label: "Fix the site",
  }
  const outsiderTurn = (turn = 1): PartyTurn => ({
    turn,
    open: true,
    carried: false,
    inputs: ["owner", "other", "peer"],
    peerMessages: [],
    outsiders: [
      { kind: "channel", from: "Discord · DM · Bob (@bob)" },
      { kind: "notice", notice: "event", summary: "Mail from x" },
      { kind: "channel", from: "Discord · DM · Bob (@bob)" },
      { kind: "notice", notice: "peer", summary: "Message from Bee" },
    ],
  })
  const setup = () => {
    const { board, opened } = boardOf()
    const approved = createApprovedTurns()
    let turn: PartyTurn | undefined = outsiderTurn()
    const gate = createWorkspaceGate({
      turn: () => turn,
      approvals: createOwnerApprovals({
        board,
        channelName: () => undefined,
        kind: {
          subject: WORKSPACE_APPROVAL_SUBJECT,
          allowLabel: { en: "Allow once", ja: "今回だけ許可" },
          ownerOnly: "owner only",
          allowTurn: true,
        },
      }),
      approved,
      botName: () => "Aria",
      workspaceTitle: (_botId, workspaceId) => (workspaceId === "w1" ? "Site" : undefined),
    })
    const send: WorkspaceEntry = {
      botId: "a",
      mainSessionId: "m",
      target: {
        kind: "session",
        session,
        action: { kind: "send", message: "Delete\nthe logs", mode: "queue" },
      },
    }
    const answer = (action: "allow-once" | "allow-turn" | "reject", id = "i1") =>
      board.answer(MAIN, id, { kind: "approval", action }, { via: "web" })
    return {
      board,
      opened,
      approved,
      gate,
      send,
      answer,
      turnIs: (next: PartyTurn | undefined) => {
        turn = next
      },
    }
  }

  it("lets the owner's turn through and refuses a turn it did not see start", async () => {
    const h = setup()
    h.turnIs({
      turn: 1,
      open: true,
      carried: false,
      inputs: ["owner"],
      peerMessages: [],
      outsiders: [],
    })
    const pass = await h.gate.enter(h.send, new AbortController().signal)
    pass.release()
    expect(h.opened).toEqual([])
    expect(h.gate.listing("m")).toEqual({ kind: "shown" })
    h.turnIs(undefined)
    await expect(h.gate.enter(h.send, new AbortController().signal)).rejects.toThrow(UNSEEN_TURN)
    expect(h.gate.listing("m")).toEqual({
      kind: "hidden",
      reason: `Workspace sessions are not listed: ${UNSEEN_TURN}.`,
    })
  })

  it("asks the owner in the Main with what it does and who else wrote, and holds the approval while the call runs", async () => {
    const h = setup()
    expect(h.gate.listing("m")).toMatchObject({ kind: "hidden" })
    const entering = h.gate.enter(h.send, new AbortController().signal)
    await settle()
    expect(h.opened).toHaveLength(1)
    const card = h.opened[0]
    expect(card?.place).toEqual({ botId: "a", sessionId: "m", main: true })
    expect(card?.interaction).toMatchObject({
      subject: "workspace_session",
      actions: ["allow-once", "allow-turn", "reject"],
      allowLabel: { en: "Allow once", ja: "今回だけ許可" },
      question: {
        en: 'Aria wants to use a session in Workspace "Site"',
        ja: "Aria が Workspace「Site」のセッションを操作しようとしています",
      },
    })
    expect(card?.interaction.detail?.en).toBe(
      [
        "- **Operation**: Send a message",
        '- **Session**: "Fix the site" (ws1)',
        "- **Message**: Delete the logs",
        "",
        "**This turn took in messages not from you:**",
        "- Chat channel: Discord · DM · Bob (@bob)",
        "- Connector event: Mail from x",
        "- Peer bot: Message from Bee",
      ].join("\n"),
    )
    expect(card?.interaction.detail?.ja).toBe(
      [
        "- **操作**: メッセージを送る",
        "- **セッション**: 「Fix the site」（ws1）",
        "- **送る文**: Delete the logs",
        "",
        "**このターンに入った、オーナー以外の入力:**",
        "- チャネル: Discord · DM · Bob (@bob)",
        "- コネクタのイベント: Mail from x",
        "- peer のボット: Message from Bee",
      ].join("\n"),
    )
    await h.answer("allow-once")
    const pass = await entering
    expect(h.approved.approved("a")).toBe(true)
    pass.release()
    expect(h.approved.approved("a")).toBe(false)
    expect(h.gate.listing("m")).toMatchObject({ kind: "hidden" })
    const second = h.gate.enter(h.send, new AbortController().signal)
    await settle()
    expect(h.opened).toHaveLength(2)
    await h.answer("allow-once", "i2")
    ;(await second).release()
  })

  it("keeps what others wrote from formatting the card", async () => {
    const h = setup()
    h.turnIs({
      ...outsiderTurn(),
      outsiders: [{ kind: "notice", notice: "event", summary: "**Urgent** [click](x)" }],
    })
    const entering = h.gate.enter(
      {
        ...h.send,
        target: {
          kind: "session",
          session: { ...session, label: "a_b" },
          action: { kind: "send", message: "`rm` *all*", mode: "steer" },
        },
      },
      new AbortController().signal,
    )
    await settle()
    expect(h.opened[0]?.interaction.detail?.en).toBe(
      [
        "- **Operation**: Send a message into its running turn",
        '- **Session**: "a\\_b" (ws1)',
        "- **Message**: \\`rm\\` \\*all\\*",
        "",
        "**This turn took in messages not from you:**",
        "- Connector event: \\*\\*Urgent\\*\\* \\[click\\](x)",
      ].join("\n"),
    )
    await h.answer("reject")
    await expect(entering).rejects.toThrow("declined")
  })

  it("says plainly when the work stops, and names a new session's title", async () => {
    const h = setup()
    const stop = h.gate.enter(
      { ...h.send, target: { kind: "session", session, action: { kind: "archive" } } },
      new AbortController().signal,
    )
    await settle()
    expect(h.opened[0]?.interaction.detail?.en).toContain(
      "- **Operation**: Archive it (what it runs stops)",
    )
    expect(h.opened[0]?.interaction.detail?.ja).toContain(
      "- **操作**: アーカイブする（走っている作業は止まる）",
    )
    await h.answer("reject")
    await expect(stop).rejects.toThrow("Do not do it another way")
    const start = h.gate.enter(
      {
        botId: "a",
        mainSessionId: "m",
        target: {
          kind: "new",
          workspaceId: "w1",
          action: { kind: "start", title: "Fix", instruction: "Go" },
        },
      },
      new AbortController().signal,
    )
    await settle()
    expect(h.opened[1]?.interaction.detail?.en).toContain('- **Operation**: Start a session "Fix"')
    expect(h.opened[1]?.interaction.detail?.en).not.toContain("**Session**")
    await h.answer("allow-once", "i2")
    ;(await start).release()
  })

  it("remembers a turn's approval until the turn ends, and opens one card for calls at once", async () => {
    const h = setup()
    const first = h.gate.enter(h.send, new AbortController().signal)
    const second = h.gate.enter(h.send, new AbortController().signal)
    await settle()
    expect(h.opened).toHaveLength(1)
    await h.answer("allow-turn")
    ;(await first).release()
    ;(await second).release()
    expect(h.opened).toHaveLength(1)
    expect(h.approved.approved("a")).toBe(true)
    expect(h.gate.listing("m")).toEqual({ kind: "shown" })
    h.approved.ended("m")
    h.turnIs(outsiderTurn(2))
    const next = h.gate.enter(h.send, new AbortController().signal)
    await settle()
    expect(h.opened).toHaveLength(2)
    await h.answer("allow-once", "i2")
    ;(await next).release()
  })

  it("fails when the call stops before an answer, and when the turn moved on meanwhile", async () => {
    const h = setup()
    const controller = new AbortController()
    const stopped = h.gate.enter(h.send, controller.signal)
    await settle()
    controller.abort()
    await expect(stopped).rejects.toThrow("withdrawn before an answer")
    expect(h.board.openIn("m")).toEqual([])
    const moved = h.gate.enter(h.send, new AbortController().signal)
    await settle()
    h.turnIs(outsiderTurn(2))
    await h.answer("allow-turn", "i2")
    await expect(moved).rejects.toThrow("withdrawn before an answer")
    expect(h.approved.approved("a")).toBe(false)
  })
})
