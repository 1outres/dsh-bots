import type { PendingCall, TargetKindHandle, ToolOutcome } from "@loutres/dsh-connectors/contract"
import { describe, expect, it } from "vitest"
import { createConnectorApprovals } from "../src/host/approvals/approvals"
import { APPROVALS_DOMAIN, approvalActionSchema } from "../src/host/approvals/domain"
import { brokerSetup, settle } from "./approvals-support"

const handle = (outcome: ToolOutcome): TargetKindHandle => ({
  changed() {},
  async removed() {},
  surface() {
    throw new Error("the test uses no target surface")
  },
  async runApproved() {
    return outcome
  },
  async withdraw() {},
  dispose() {},
})

const platformCall = (token: string): PendingCall => ({
  token: { value: token },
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

describe("the approvals domain", () => {
  it("stores the platform entry and token of an approval", () => {
    expect(APPROVALS_DOMAIN.name).toBe("dsh_bot_approvals")
    const action = {
      id: "act-1",
      botId: "b1",
      connectorId: "wiki",
      tool: "edit",
      args: { page: "Home" },
      preview: { title: "Edit Home?", fields: [] },
      entryId: "entry-1",
      token: { value: "tok-1" },
      sessionId: "main-1",
      createdAt: 1,
      expiresAt: 10_000,
      status: { state: "pending" },
    }
    expect(approvalActionSchema.parse(action)).toMatchObject({
      entryId: "entry-1",
      token: { value: "tok-1" },
    })
    expect(
      approvalActionSchema.parse({
        ...action,
        entryId: undefined,
        token: undefined,
        status: { state: "cancelled", finishedAt: 2 },
      }),
    ).toMatchObject({ status: { state: "cancelled" } })
  })

  it("decides a platform action through the approvals service and runs it once", async () => {
    const setup = brokerSetup({
      platform: {
        handle: () =>
          handle({
            kind: "result",
            result: { text: "edited Home", data: { edited: true } },
          }),
      },
    })
    const approvals = createConnectorApprovals({
      ledger: setup.ledger,
      broker: setup.broker,
      connectorName: (id) => id,
      exists: (botId) => setup.bots.has(botId),
      now: setup.clock.now,
    })
    const pending = setup.broker.submit(platformCall("tok-1"), new AbortController().signal)
    await settle()
    const [action] = setup.ledger.list("b1")
    if (action === undefined) throw new Error("the call was not kept in the ledger")
    const decided = await approvals.fromWeb(
      { kind: "owner" },
      "b1",
      action.id,
      "approve",
      "request-1",
    )
    expect(decided).toMatchObject({
      accepted: true,
      action: { id: action.id },
    })
    const outcome = await pending
    expect(outcome).toMatchObject({
      kind: "result",
      result: {
        data: { actionId: action.id, state: "succeeded", result: { edited: true } },
      },
    })
    expect(setup.ledger.get(action.id)?.status.state).toBe("succeeded")
  })
})
