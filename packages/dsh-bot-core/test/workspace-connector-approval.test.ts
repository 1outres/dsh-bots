import type { Agent } from "@deepseek-ai/dsh-agent"
import { describe, expect, it } from "vitest"
import { connectorTools } from "../src/connector-contract"
import type { SharedConnector } from "../src/contract"
import type { DshApprovalOutcome } from "../src/host/interactions/dsh"
import {
  createWorkspaceApprovals,
  type WorkspaceApprovalRequest,
  type WorkspaceApprovalService,
  type WorkspaceApprovals,
} from "../src/host/workspace-connectors/approval"
import { createWorkspaceAsk, type WorkspaceAskRequest } from "../src/host/workspace-connectors/ask"
import { workspaceSubject } from "../src/shared/connectors"
import { brokerSetup } from "./connectors-support"
import { connection, type WikiCall, wikiConnector } from "./support/workspace-connectors"

const DEV = { id: "dev" } as unknown as Agent

const mirror = (tools: SharedConnector["tools"]): SharedConnector => ({
  id: "mirror",
  name: "Mirror",
  subjects: ["bot", "workspace"],
  sessions: "main",
  connections: { kind: "oauth", provider: "acme", scopes: ["wiki"] },
  tools,
})

async function askSetup(options: { approvals?: WorkspaceApprovals | null } = {}) {
  const calls: WikiCall[] = []
  const setup = brokerSetup({
    workspaceFiles: (sessionId) => ({
      workspace: `/src/${sessionId}`,
      readFile: async (path) => new TextEncoder().encode(path),
    }),
  })
  setup.catalog.register(wikiConnector(calls))
  await setup.connectionStore.put(connection("conn-a", "ann"))
  const requests: WorkspaceApprovalRequest[] = []
  const logged: string[] = []
  const state: { outcome: DshApprovalOutcome } = { outcome: "allowed-once" }
  const approver: WorkspaceApprovals = {
    async request(request) {
      requests.push(request)
      return state.outcome
    },
  }
  let ids = 0
  const ask = createWorkspaceAsk({
    approvals: options.approvals === null ? undefined : (options.approvals ?? approver),
    runs: setup.runs,
    newId: () => `approval-${++ids}`,
    now: setup.clock.now,
    log: (message) => logged.push(message),
  })
  const entry = (connectorId: string, tool: string) => {
    const found = setup.catalog.tool(connectorId, tool)
    if (found === undefined) throw new Error(`no ${connectorId}_${tool}`)
    return found
  }
  const request = (
    connectorId: string,
    tool: string,
    args: object,
    extra: { callId?: string; signal?: AbortSignal } = {},
  ): WorkspaceAskRequest => ({
    subject: workspaceSubject("w1"),
    entry: entry(connectorId, tool),
    connection: connection("conn-a", "ann"),
    agent: DEV,
    callId: extra.callId ?? "call-1",
    signal: extra.signal ?? new AbortController().signal,
    args: args as never,
  })
  return {
    ...setup,
    calls,
    ask,
    request,
    requests,
    logged,
    answer(outcome: DshApprovalOutcome) {
      state.outcome = outcome
    },
  }
}

const EDIT = { account: "ann@acme.test", page: "p" }
const REASON = "Wiki as ann@acme.test: Edit p at revision 7?"

describe("Workspace approvals: asking the user", () => {
  it("asks with the connector, the account and the preview, and logs the action id", async () => {
    const s = await askSetup()
    const signal = new AbortController().signal
    const outcome = await s.ask.ask(s.request("wiki", "edit", EDIT, { signal }))
    expect(outcome).toEqual({
      kind: "approved",
      actionId: "approval-1",
      approvedAt: s.clock.now(),
      snapshot: { page: "p", revision: 7 },
    })
    expect(s.requests).toEqual([
      {
        agent: DEV,
        toolName: "wiki_edit",
        callId: "call-1",
        reason: REASON,
        displayReason: {
          en: REASON,
          ja: "Wiki（ann@acme.test として）: Edit p at revision 7?",
        },
        signal,
      },
    ])
    expect(s.logged).toEqual([
      `bot-core: connector approval "approval-1" asked for wiki_edit in call call-1: ${REASON}. The answer was allowed-once.`,
    ])
    expect(s.calls).toEqual([])
  })

  it("names the account with its label and its email when they differ", async () => {
    const s = await askSetup()
    const labelled = { ...connection("conn-a", "ann"), label: "Ann" }
    const outcome = await s.ask.ask({ ...s.request("wiki", "edit", EDIT), connection: labelled })
    expect(outcome.kind).toBe("approved")
    expect(s.requests[0]?.reason).toBe("Wiki as Ann <ann@acme.test>: Edit p at revision 7?")
    expect(s.requests[0]?.displayReason).toEqual({
      en: "Wiki as Ann <ann@acme.test>: Edit p at revision 7?",
      ja: "Wiki（Ann <ann@acme.test> として）: Edit p at revision 7?",
    })
  })

  it("gives every call its own action id and its own call id", async () => {
    const s = await askSetup()
    await s.ask.ask(s.request("wiki", "edit", EDIT, { callId: "call-1" }))
    await s.ask.ask(s.request("wiki", "edit", EDIT, { callId: "call-2" }))
    expect(s.requests.map((request) => request.callId)).toEqual(["call-1", "call-2"])
    expect(s.logged).toEqual([
      `bot-core: connector approval "approval-1" asked for wiki_edit in call call-1: ${REASON}. The answer was allowed-once.`,
      `bot-core: connector approval "approval-2" asked for wiki_edit in call call-2: ${REASON}. The answer was allowed-once.`,
    ])
  })

  it("asks without a snapshot for a tool that has none", async () => {
    const s = await askSetup()
    const outcome = await s.ask.ask(
      s.request("wiki", "search", { account: "ann@acme.test", query: "x" }),
    )
    expect(outcome).toEqual({
      kind: "approved",
      actionId: "approval-1",
      approvedAt: s.clock.now(),
      snapshot: undefined,
    })
    expect(s.requests[0]?.reason).toBe("Wiki as ann@acme.test: Search x?")
  })

  it("says why the tool did not run when the user refuses it", async () => {
    const s = await askSetup()
    s.answer("rejected")
    expect(await s.ask.ask(s.request("wiki", "edit", EDIT))).toEqual({
      kind: "refused",
      reply: {
        text: "wiki_edit did not run: it needs the user's approval, and the user did not give it. Approval prompts may be turned off in this session.",
        data: { status: "not-run", reason: "rejected" },
      },
    })
    s.answer("cancelled")
    expect(await s.ask.ask(s.request("wiki", "edit", EDIT))).toMatchObject({
      kind: "refused",
      reply: {
        text: "wiki_edit did not run: the question for the user's approval was withdrawn before they answered.",
        data: { status: "not-run", reason: "cancelled" },
      },
    })
    s.answer("unavailable")
    expect(await s.ask.ask(s.request("wiki", "edit", EDIT))).toMatchObject({
      kind: "refused",
      reply: {
        text: "wiki_edit did not run: DeepSeek Harness could not ask the user for approval, and wiki_edit never runs without the user's approval.",
        data: { status: "not-run", reason: "unavailable" },
      },
    })
    expect(s.calls).toEqual([])
  })

  it("fails clearly when this DSH has no approval service", async () => {
    const s = await askSetup({ approvals: null })
    await expect(s.ask.ask(s.request("wiki", "edit", EDIT))).rejects.toThrow(
      "wiki_edit needs the user's approval before it runs, but this DeepSeek Harness has no approval service, so it did not run.",
    )
    expect(s.requests).toEqual([])
    expect(s.logged).toEqual([])
    expect(s.calls).toEqual([])
  })

  it("fails when the tool cannot describe the call", async () => {
    const s = await askSetup()
    s.catalog.register(
      mirror([
        connectorTools().tool({
          name: "note",
          description: "Write a note.",
          parameters: {},
          permission: "ask",
          preview: () => ({ title: " ", fields: [] }),
          execute: async () => ({ text: "noted" }),
        }),
      ]),
    )
    await expect(s.ask.ask(s.request("mirror", "note", {}))).rejects.toThrow(
      "mirror_note: the preview has no title",
    )
    expect(s.requests).toEqual([])
  })

  it("fails clearly when the preview is not an object", async () => {
    const s = await askSetup()
    s.catalog.register(
      mirror([
        connectorTools().tool({
          name: "note",
          description: "Write a note.",
          parameters: {},
          permission: "ask",
          preview: () => null as never,
          execute: async () => ({ text: "noted" }),
        }),
      ]),
    )
    await expect(s.ask.ask(s.request("mirror", "note", {}))).rejects.toThrow(
      "mirror_note: the preview is not an object",
    )
    expect(s.requests).toEqual([])
    expect(s.logged).toEqual([])
  })

  it("fails when the snapshot cannot be read", async () => {
    const s = await askSetup()
    s.catalog.register(
      mirror([
        connectorTools().tool({
          name: "note",
          description: "Write a note.",
          parameters: {},
          permission: "ask",
          async snapshot() {
            throw new Error("the page is not there")
          },
          preview: () => ({ title: "Write a note?", fields: [] }),
          execute: async () => ({ text: "noted" }),
        }),
      ]),
    )
    await expect(s.ask.ask(s.request("mirror", "note", {}))).rejects.toThrow(
      "mirror_note could not read what this call concerns: the page is not there",
    )
    expect(s.requests).toEqual([])
  })

  it("fails when the approval service cannot be asked, and logs why", async () => {
    const s = await askSetup({
      approvals: {
        request: async () => {
          throw new Error("approval.request() outside an open turn")
        },
      },
    })
    await expect(s.ask.ask(s.request("wiki", "edit", EDIT))).rejects.toThrow(
      "wiki_edit could not ask the user for approval: approval.request() outside an open turn",
    )
    expect(s.logged).toEqual([
      `bot-core: connector approval "approval-1" asked for wiki_edit in call call-1: ${REASON}. The question failed: approval.request() outside an open turn.`,
    ])
  })
})

describe("Workspace approvals: the DSH adapter", () => {
  it("brands the call id and hands the question to the approval service", async () => {
    const asked: Parameters<WorkspaceApprovalService["request"]>[0][] = []
    const approvals = createWorkspaceApprovals({
      async request(request) {
        asked.push(request)
        return "allowed-once"
      },
    })
    const signal = new AbortController().signal
    const outcome = await approvals.request({
      agent: DEV,
      toolName: "wiki_edit",
      callId: "call-1",
      reason: REASON,
      displayReason: { en: REASON, ja: "Wiki（ann@acme.test として）: Edit p at revision 7?" },
      signal,
    })
    expect(outcome).toBe("allowed-once")
    expect(asked).toEqual([
      {
        agent: DEV,
        toolName: "wiki_edit",
        callId: "call-1",
        reason: REASON,
        displayReason: { en: REASON, ja: "Wiki（ann@acme.test として）: Edit p at revision 7?" },
        signal,
      },
    ])
  })
})
