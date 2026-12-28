import type {
  ApprovalToken,
  ApprovedRun,
  ConnectorReadiness,
  PendingCall,
  TargetKindHandle,
  TargetRef,
  ToolOutcome,
} from "@loutres/dsh-connectors/contract"
import { describe, expect, it } from "vitest"
import type { ConnectorAction } from "../src/shared/approvals"
import { brokerSetup, settle } from "./approvals-support"

const bot: TargetRef = { kind: "bot", id: "b1" }
const entryId = "entry-1"

function fakePlatform() {
  let state: ConnectorReadiness = { state: "ready", since: 0 }
  const listeners = new Set<(target: TargetRef, entryId: string) => void>()
  const runCalls: ApprovedRun[] = []
  const withdrawn: ApprovalToken[] = []
  let outcome: ToolOutcome = {
    kind: "result",
    result: { text: "ran the call", data: { ok: true } },
  }
  const handle: TargetKindHandle = {
    changed() {},
    async removed() {},
    surface() {
      throw new Error("the test uses no target surface")
    },
    async runApproved(run) {
      runCalls.push(run)
      return outcome
    },
    async withdraw(token) {
      withdrawn.push(token)
    },
    dispose() {},
  }
  return {
    handle,
    readiness: {
      readiness: () => state,
      subscribe(listener: (target: TargetRef, entryId: string) => void) {
        listeners.add(listener)
        return () => {
          listeners.delete(listener)
        }
      },
    },
    setReady(ready: boolean) {
      state = ready
        ? { state: "ready", since: 0 }
        : { state: "preparing", since: 0, stage: { kind: "queued", since: 0 } }
      for (const listener of [...listeners]) listener(bot, entryId)
    },
    runCalls,
    withdrawn,
    setOutcome(next: ToolOutcome) {
      outcome = next
    },
  }
}

const platformCall = (token: string, overrides: Partial<PendingCall> = {}): PendingCall => ({
  token: { value: token },
  target: { kind: "bot", id: "b1", title: "Mia" },
  entry: {
    id: entryId,
    source: "wiki",
    connector: "wiki",
    scope: { kind: "target", target: bot },
  },
  tool: "edit",
  toolName: "wiki_edit",
  args: { page: "Home" },
  preview: { title: "Edit Home?", fields: [] },
  sessionId: "main-1",
  ask: { waitMs: 1_000, ttlMs: 10_000 },
  ...overrides,
})

const signal = () => new AbortController().signal
const web = { kind: "web" } as const

function platformSetup() {
  const platform = fakePlatform()
  const setup = brokerSetup({
    platform: {
      handle: () => platform.handle,
      readiness: platform.readiness,
    },
  })
  return { ...setup, platform }
}

describe("the platform approval broker", () => {
  it("stores the entry and token and runs a call approved during the wait", async () => {
    const setup = platformSetup()
    const pending = setup.broker.submit(platformCall("tok-1"), signal())
    await settle()
    const [action] = setup.ledger.list("b1")
    expect(action).toMatchObject({ id: "act-1", entryId, token: { value: "tok-1" } })
    expect(action?.status.state).toBe("pending")
    await setup.broker.recordDecision({
      botId: "b1",
      actionId: "act-1",
      decision: "approve",
      origin: web,
    })
    const outcome = await pending
    expect(outcome).toMatchObject({
      kind: "result",
      result: {
        data: { actionId: "act-1", state: "succeeded", result: { ok: true } },
        text: expect.stringContaining("ran the call"),
      },
    })
    expect(setup.platform.runCalls).toHaveLength(1)
    expect(setup.platform.runCalls[0]).toMatchObject({
      token: { value: "tok-1" },
      decision: { kind: "approve", at: setup.clock.now() },
    })
    expect(setup.platform.withdrawn).toEqual([])
    expect(setup.notices).toEqual([])
    expect(setup.ledger.get("act-1")?.status.state).toBe("succeeded")
  })

  it("returns pending after the wait and notices the result of a later approval", async () => {
    const setup = platformSetup()
    const pending = setup.broker.submit(platformCall("tok-1"), signal())
    await setup.clock.advance(1_000)
    const outcome = await pending
    expect(outcome.kind).toBe("pending")
    if (outcome.kind === "pending") expect(outcome.message).toMatch(/Awaiting the user's approval/)
    expect(setup.notices).toEqual([])
    await setup.broker.recordDecision({
      botId: "b1",
      actionId: "act-1",
      decision: "approve",
      origin: web,
    })
    await settle()
    expect(setup.notices).toHaveLength(1)
    expect(setup.notices[0]?.botId).toBe("b1")
    expect(setup.notices[0]?.notice.text).toContain('"ok": true')
  })

  it("withdraws the new token when the same call is already waiting", async () => {
    const setup = platformSetup()
    const first = setup.broker.submit(
      platformCall("tok-1", { ask: { waitMs: 10_000, ttlMs: 10_000 } }),
      signal(),
    )
    await settle()
    const second = await setup.broker.submit(
      platformCall("tok-2", { ask: { waitMs: 0, ttlMs: 10_000 } }),
      signal(),
    )
    expect(second.kind).toBe("pending")
    expect(setup.platform.withdrawn).toEqual([{ value: "tok-2" }])
    expect(setup.ledger.list("b1")).toHaveLength(1)
    await setup.broker.recordDecision({
      botId: "b1",
      actionId: "act-1",
      decision: "approve",
      origin: web,
    })
    expect((await first).kind).toBe("result")
    expect(setup.platform.runCalls).toHaveLength(1)
    expect(setup.platform.runCalls[0]?.token).toEqual({ value: "tok-1" })
  })

  it("withdraws the token when the action is cancelled", async () => {
    const setup = platformSetup()
    const pending = setup.broker.submit(
      platformCall("tok-1", { ask: { waitMs: 10_000, ttlMs: 10_000 } }),
      signal(),
    )
    await settle()
    const reply = await setup.broker.cancel("b1", "act-1")
    expect(reply.data).toMatchObject({ actionId: "act-1", state: "cancelled" })
    await settle()
    expect(setup.platform.withdrawn).toEqual([{ value: "tok-1" }])
    expect(setup.ledger.get("act-1")?.status.state).toBe("cancelled")
    expect((await pending).kind).toBe("result")
  })

  it("withdraws the token when the action expires", async () => {
    const setup = platformSetup()
    const pending = setup.broker.submit(
      platformCall("tok-1", { ask: { waitMs: 1_000, ttlMs: 5_000 } }),
      signal(),
    )
    await setup.clock.advance(1_000)
    expect((await pending).kind).toBe("pending")
    await setup.clock.advance(4_000)
    await settle()
    expect(setup.ledger.get("act-1")?.status.state).toBe("expired")
    expect(setup.platform.withdrawn).toEqual([{ value: "tok-1" }])
  })

  it("waits for the entry to be ready after approval before running", async () => {
    const setup = platformSetup()
    setup.platform.setReady(false)
    const pending = setup.broker.submit(
      platformCall("tok-1", { ask: { waitMs: 10_000, ttlMs: 10_000 } }),
      signal(),
    )
    await settle()
    await setup.broker.recordDecision({
      botId: "b1",
      actionId: "act-1",
      decision: "approve",
      origin: web,
    })
    await settle()
    expect(setup.platform.runCalls).toEqual([])
    expect(setup.ledger.get("act-1")?.status.state).toBe("approved")
    setup.platform.setReady(true)
    await settle()
    expect(setup.platform.runCalls).toHaveLength(1)
    expect((await pending).kind).toBe("result")
  })

  it("marks executing actions interrupted on restart and resumes approved ones", async () => {
    const platform = fakePlatform()
    const decision = { decision: "approve", origin: web, at: 900_001 } as const
    const executing: ConnectorAction = {
      id: "act-exec",
      botId: "b1",
      connectorId: "wiki",
      tool: "edit",
      args: { page: "Home" },
      preview: { title: "Edit Home?", fields: [] },
      entryId,
      token: { value: "tok-exec" },
      sessionId: "main-1",
      createdAt: 900_000,
      expiresAt: 1_010_000,
      status: { state: "executing", decision, startedAt: 900_002 },
    }
    const approved: ConnectorAction = {
      ...executing,
      id: "act-approved",
      token: { value: "tok-approved" },
      status: { state: "approved", decision },
    }
    const setup = brokerSetup({
      actions: new Map([
        [executing.id, executing],
        [approved.id, approved],
      ]),
      platform: {
        handle: () => platform.handle,
        readiness: platform.readiness,
      },
    })
    await setup.broker.recover()
    await settle()
    expect(setup.ledger.get("act-exec")?.status.state).toBe("interrupted")
    expect(setup.ledger.get("act-approved")?.status.state).toBe("succeeded")
    expect(platform.runCalls.map((run) => run.token.value)).toEqual(["tok-approved"])
  })
})
