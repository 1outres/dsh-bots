import type {
  ApprovalToken,
  PendingCall,
  TargetKindHandle,
  ToolOutcome,
} from "@loutres/dsh-connectors/contract"
import { describe, expect, it } from "vitest"
import {
  createPendingToolsProvider,
  PENDING_CANCEL_TOOL,
  PENDING_LIST_TOOL,
} from "../src/host/approvals/pending-tools"
import { brokerSetup, settle } from "./approvals-support"

const handle = (withdrawn: ApprovalToken[]): TargetKindHandle => {
  const outcome: ToolOutcome = { kind: "result", result: { data: { ok: true } } }
  return {
    changed() {},
    async removed() {},
    surface() {
      throw new Error("the test uses no target surface")
    },
    async runApproved() {
      return outcome
    },
    async withdraw(token) {
      withdrawn.push(token)
    },
    dispose() {},
  }
}

const platformCall = (): PendingCall => ({
  token: { value: "tok-1" },
  target: { kind: "bot", id: "b1", title: "Mia" },
  entry: {
    id: "entry-1",
    source: "wiki",
    connector: "wiki",
    scope: { kind: "target", target: { kind: "bot", id: "b1" } },
  },
  tool: "edit",
  toolName: "wiki_edit",
  args: { page: "Home" },
  preview: { title: "Edit Home?", fields: [] },
  sessionId: "main-1",
  ask: { waitMs: 10_000, ttlMs: 10_000 },
})

const call = (toolName: string, args: PendingCall["args"] = {}) => ({
  sessionId: "main-1",
  sessionClass: "main",
  toolName,
  args,
  signal: new AbortController().signal,
})

async function setup() {
  const withdrawn: ApprovalToken[] = []
  const base = brokerSetup({ platform: { handle: () => handle(withdrawn) } })
  const pendingTools = createPendingToolsProvider({ broker: base.broker, ledger: base.ledger })
  return { ...base, pendingTools, withdrawn }
}

describe("the pending connector tools provider", () => {
  it("offers the list and cancel tools only to the Main session", async () => {
    const { pendingTools } = await setup()
    expect(pendingTools.tools("b1").map((tool) => tool.name)).toEqual([
      PENDING_LIST_TOOL,
      PENDING_CANCEL_TOOL,
    ])
    expect(pendingTools.tools("b1", "main").map((tool) => tool.name)).toEqual([
      PENDING_LIST_TOOL,
      PENDING_CANCEL_TOOL,
    ])
    expect(pendingTools.tools("b1", "web")).toEqual([])
  })

  it("lists the bot's waiting actions", async () => {
    const { broker, pendingTools } = await setup()
    const pending = broker.submit(platformCall(), new AbortController().signal)
    await settle()
    const outcome = await pendingTools.call("b1", call(PENDING_LIST_TOOL))
    expect(outcome).toMatchObject({
      kind: "result",
      result: { data: { actions: [{ actionId: "act-1", state: "pending" }] } },
    })
    await broker.cancel("b1", "act-1")
    await pending
  })

  it("cancels an action and withdraws its platform token", async () => {
    const { broker, pendingTools, ledger, withdrawn } = await setup()
    const pending = broker.submit(platformCall(), new AbortController().signal)
    await settle()
    const outcome = await pendingTools.call("b1", call(PENDING_CANCEL_TOOL, { action_id: "act-1" }))
    expect(outcome).toMatchObject({
      kind: "result",
      result: { data: { actionId: "act-1", state: "cancelled" } },
    })
    await settle()
    expect(ledger.get("act-1")?.status.state).toBe("cancelled")
    expect(withdrawn).toEqual([{ value: "tok-1" }])
    await pending
  })

  it("refuses a cancel without an action id and hides other tools", async () => {
    const { pendingTools } = await setup()
    expect(await pendingTools.call("b1", call(PENDING_CANCEL_TOOL))).toEqual({
      kind: "refused",
      reason: "action_id must be an action id",
    })
    expect(await pendingTools.call("b1", call("wiki_edit"))).toEqual({
      kind: "refused",
      reason: "wiki_edit is not a pending connector tool",
    })
  })

  it("tells one bot's listeners when its actions change", async () => {
    const { ledger, pendingTools } = await setup()
    let changes = 0
    const off = pendingTools.subscribe("b1", () => {
      changes += 1
    })
    await ledger.create({
      id: "act-1",
      botId: "b1",
      connectorId: "wiki",
      tool: "edit",
      args: {},
      preview: { title: "Edit?", fields: [] },
      sessionId: "main-1",
      createdAt: 1,
      expiresAt: 1_001_000,
      status: { state: "pending" },
    })
    await ledger.create({
      id: "act-2",
      botId: "b2",
      connectorId: "wiki",
      tool: "edit",
      args: {},
      preview: { title: "Edit?", fields: [] },
      sessionId: "main-2",
      createdAt: 1,
      expiresAt: 1_001_000,
      status: { state: "pending" },
    })
    off()
    expect(changes).toBe(1)
  })
})
