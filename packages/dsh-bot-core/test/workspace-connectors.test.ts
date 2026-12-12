import type { Agent } from "@deepseek-ai/dsh-agent"
import type { ToolDefinition } from "@deepseek-ai/dsh-tools"
import { describe, expect, it, vi } from "vitest"
import { connectorTools } from "../src/connector-contract"
import type { SharedConnector } from "../src/contract"
import { createExclusiveRuns, type ExclusiveRuns } from "../src/host/connectors/exclusive"
import type { DshApprovalOutcome } from "../src/host/interactions/dsh"
import type {
  WorkspaceApprovalRequest,
  WorkspaceApprovals,
} from "../src/host/workspace-connectors/approval"
import { createWorkspaceAsk } from "../src/host/workspace-connectors/ask"
import { createWorkspaceConnectorRunner } from "../src/host/workspace-connectors/runner"
import { createWorkspaceConnectorSurface } from "../src/host/workspace-connectors/surface"
import { registerWorkspaceConnectorTools } from "../src/host/workspace-connectors/tools"
import { botSubject, workspaceSubject } from "../src/shared/connectors"
import { brokerSetup } from "./connectors-support"
import {
  connection,
  deskConnector,
  plainConnector,
  type WikiCall,
  wikiConnector,
} from "./support/workspace-connectors"

const w1 = workspaceSubject("w1")

type Link = { readonly kind: "root" } | { readonly kind: "subagent"; readonly parent?: string }

function trackingExclusive() {
  const runs = createExclusiveRuns()
  const log: string[] = []
  let depth = 0
  let peak = 0
  return {
    log,
    peak: () => peak,
    runs: {
      run<T>(key: string, signal: AbortSignal, work: () => Promise<T>): Promise<T> {
        return runs.run(key, signal, async () => {
          depth += 1
          peak = Math.max(peak, depth)
          log.push("enter")
          try {
            return await work()
          } finally {
            depth -= 1
            log.push("exit")
          }
        })
      },
    } satisfies ExclusiveRuns,
  }
}

async function workspaceSetup(
  options: {
    approvals?: WorkspaceApprovals | null
    exclusive?: ExclusiveRuns
    canWriteFiles?: () => boolean
    subscribeWrites?: (listener: () => void) => () => void
  } = {},
) {
  const calls: WikiCall[] = []
  const setup = brokerSetup({
    workspaceFiles: (sessionId) => ({
      workspace: `/src/${sessionId}`,
      readFile: async (path) => new TextEncoder().encode(path),
    }),
  })
  let unregisterWiki = setup.catalog.register(wikiConnector(calls))
  setup.catalog.register(deskConnector())
  await setup.connectionStore.put(connection("conn-a", "ann"))
  await setup.connectionStore.put(connection("conn-b", "bob"))
  const links = new Map<string, Link>([
    ["dev", { kind: "root" }],
    ["managed", { kind: "root" }],
    ["kid", { kind: "subagent", parent: "dev" }],
    ["grandkid", { kind: "subagent", parent: "kid" }],
    ["orphan", { kind: "subagent" }],
    ["lost", { kind: "subagent", parent: "nobody" }],
    ["loose", { kind: "root" }],
    ["other", { kind: "root" }],
  ])
  const members = new Map([
    ["dev", "w1"],
    ["managed", "w1"],
    ["other", "w2"],
  ])
  let broken = false
  const surface = createWorkspaceConnectorSurface({
    catalog: setup.catalog,
    settings: setup.settings,
    permissions: setup.permissions,
    usableAccounts: (subject, connector) =>
      setup.accounts.usable(subject, connector).map((record) => record.id),
    workspaces: () => [...setup.workspaces.keys()],
    canWriteFiles: () => options.canWriteFiles?.() === true,
    subscribeWrites: (listener) => options.subscribeWrites?.(listener) ?? (() => {}),
    subscribeAccounts: (listener) => setup.connectionStore.subscribe(listener),
  })
  const approvals = {
    requests: [] as WorkspaceApprovalRequest[],
    outcome: "allowed-once" as DshApprovalOutcome,
    whileDeciding: undefined as (() => Promise<void>) | undefined,
  }
  const recordingApprover: WorkspaceApprovals = {
    async request(request) {
      approvals.requests.push(request)
      await approvals.whileDeciding?.()
      return approvals.outcome
    },
  }
  let approvalIds = 0
  const ask = createWorkspaceAsk({
    approvals: options.approvals === null ? undefined : (options.approvals ?? recordingApprover),
    runs: setup.runs,
    newId: () => `approval-${++approvalIds}`,
    now: setup.clock.now,
    log: (message) => setup.log.push(message),
  })
  const runner = createWorkspaceConnectorRunner({
    session(sessionId) {
      if (broken) throw new Error("the agents are gone")
      return links.get(sessionId)
    },
    workspaceOf: (sessionId) => members.get(sessionId),
    maxDepth: 4,
    surface,
    catalog: setup.catalog,
    permissions: setup.permissions,
    accounts: setup.accounts,
    runs: setup.runs,
    exclusive: options.exclusive ?? createExclusiveRuns(),
    ask,
  })
  const enable = async (workspace = w1) => {
    const wiki = setup.catalog.get("wiki")
    if (wiki === undefined) throw new Error("no wiki")
    await setup.settings.configure(workspace, wiki, { enabled: true, values: {} })
  }
  const call = (
    agentId: string,
    name: string,
    args: object,
    callId = "call-1",
    signal = new AbortController().signal,
  ) =>
    runner.call(
      { agent: { id: agentId } as unknown as Agent, name, callId, args: args as never },
      signal,
    )
  return {
    ...setup,
    calls,
    surface,
    runner,
    approvals,
    enable,
    call,
    move(agentId: string, workspaceId: string) {
      members.set(agentId, workspaceId)
    },
    registerWikiAgain() {
      unregisterWiki()
      unregisterWiki = setup.catalog.register(wikiConnector(calls))
    },
    breakAgents: () => {
      broken = true
    },
  }
}

describe("Workspace connector tools: when they are offered", () => {
  it("offer a tool to the sessions of a Workspace where its connector is on", async () => {
    const s = await workspaceSetup()
    expect(s.runner.available("dev", "wiki_search")).toBe(false)
    await s.enable()
    for (const agent of ["dev", "managed", "kid", "grandkid"]) {
      expect(s.runner.available(agent, "wiki_search")).toBe(true)
    }
    for (const agent of ["other", "loose", "orphan", "lost", "nobody"]) {
      expect(s.runner.available(agent, "wiki_search")).toBe(false)
    }
    expect(s.runner.available("dev", "wiki_accounts")).toBe(true)
    expect(s.runner.available("dev", "desk_look")).toBe(false)
    expect(s.runner.available("dev", "wiki_save")).toBe(false)
    s.breakAgents()
    expect(s.runner.available("dev", "wiki_search")).toBe(false)
  })

  it("offer a tool that writes files only when the DSH can confine writes", async () => {
    const closed = await workspaceSetup()
    await closed.enable()
    expect(closed.surface.offers().map((offer) => offer.name)).not.toContain("wiki_save")
    expect(closed.surface.route("wiki_save")).toBeUndefined()
    expect(closed.runner.available("dev", "wiki_save")).toBe(false)

    const open = await workspaceSetup({ canWriteFiles: () => true })
    await open.enable()
    expect(open.surface.offers().map((offer) => offer.name)).toContain("wiki_save")
    expect(open.surface.route("wiki_save")).toEqual({
      kind: "connector",
      connectorId: "wiki",
      tool: "save",
    })
    expect(open.surface.available("w1", "wiki_save")).toBe(true)
    expect(open.surface.available("w2", "wiki_save")).toBe(false)
    expect(open.runner.available("dev", "wiki_save")).toBe(true)
    expect(open.runner.available("other", "wiki_save")).toBe(false)
  })

  it("offers a tool that writes files when the DSH gains confinement later", async () => {
    let writable = false
    const listeners = new Set<() => void>()
    const s = await workspaceSetup({
      canWriteFiles: () => writable,
      subscribeWrites: (listener) => {
        listeners.add(listener)
        return () => {
          listeners.delete(listener)
        }
      },
    })
    await s.enable()
    expect(s.surface.route("wiki_save")).toBeUndefined()
    writable = true
    for (const listener of listeners) listener()
    expect(s.surface.route("wiki_save")).toEqual({
      kind: "connector",
      connectorId: "wiki",
      tool: "save",
    })
    writable = false
    for (const listener of listeners) listener()
    expect(s.surface.route("wiki_save")).toBeUndefined()
  })

  it("hide a tool that is disallowed for every granted account", async () => {
    const s = await workspaceSetup()
    await s.enable()
    expect(s.runner.available("dev", "wiki_purge")).toBe(false)
    await s.connectionStore.assign(w1, "conn-a", true)
    await s.connectionStore.assign(w1, "conn-b", true)
    await s.permissions.set(w1, {
      connectorId: "wiki",
      tool: "search",
      permission: "disallow",
      connectionId: "conn-a",
    })
    expect(s.runner.available("dev", "wiki_search")).toBe(true)
    await s.permissions.set(w1, {
      connectorId: "wiki",
      tool: "search",
      permission: "disallow",
      connectionId: "conn-b",
    })
    expect(s.runner.available("dev", "wiki_search")).toBe(false)
    await s.permissions.set(w1, {
      connectorId: "wiki",
      tool: "purge",
      permission: "allow",
      connectionId: "conn-b",
    })
    expect(s.runner.available("dev", "wiki_purge")).toBe(true)
  })

  it("add the neutral note when one account of the Workspace asks", async () => {
    const s = await workspaceSetup()
    await s.enable()
    await s.connectionStore.assign(w1, "conn-a", true)
    await s.connectionStore.assign(w1, "conn-b", true)
    const search = () =>
      s.surface.offers().find((offer) => offer.name === "wiki_search")?.description
    expect(search()).toBe("Search the wiki. (Wiki)")
    await s.permissions.set(w1, {
      connectorId: "wiki",
      tool: "search",
      permission: "ask",
      connectionId: "conn-a",
    })
    expect(search()).toBe(
      "Search the wiki. (Wiki) Before it runs, it may ask the user for approval.",
    )
    await s.permissions.set(w1, {
      connectorId: "wiki",
      tool: "search",
      permission: null,
      connectionId: "conn-a",
    })
    expect(search()).toBe("Search the wiki. (Wiki)")
  })

  it("have one fixed description, with the neutral note only where a tool may ask", async () => {
    const s = await workspaceSetup()
    const byName = () => new Map(s.surface.offers().map((offer) => [offer.name, offer.description]))
    expect([...byName().keys()]).toEqual([
      "wiki_search",
      "wiki_edit",
      "wiki_purge",
      "wiki_accounts",
    ])
    expect(byName().get("wiki_search")).toBe("Search the wiki. (Wiki)")
    expect(byName().get("wiki_edit")).toBe(
      "Edit a page. (Wiki) Before it runs, it may ask the user for approval.",
    )
    expect(byName().get("wiki_accounts")).toBe(
      'List the Wiki accounts you may act as in this Workspace, each with whether it can be used now. Every wiki_* tool takes one of them as "account".',
    )
    await s.enable()
    await s.permissions.set(w1, { connectorId: "wiki", tool: "search", permission: "ask" })
    expect(byName().get("wiki_search")).toBe(
      "Search the wiki. (Wiki) Before it runs, it may ask the user for approval.",
    )
    for (const description of byName().values()) expect(description).not.toMatch(/awaiting/)
  })
})

describe("Workspace connector tools: a call", () => {
  it("offers and calls a connector that has no accounts", async () => {
    const s = await workspaceSetup()
    const calls: string[] = []
    const plain = plainConnector(calls)
    s.catalog.register(plain)
    await s.settings.configure(w1, plain, { enabled: true, values: {} })
    expect(s.surface.available("w1", "plain_read")).toBe(true)
    expect(s.runner.available("dev", "plain_read")).toBe(true)
    expect(s.runner.available("dev", "plain_accounts")).toBe(false)
    const tool = s.catalog.tools().find((entry) => entry.name === "plain_read")
    expect(tool?.schema).not.toHaveProperty("properties.account")
    const reply = await s.call("dev", "plain_read", { page: "p" })
    expect(reply.text).toBe("plain ran")
    const wrote = await s.call("dev", "plain_write", { page: "q" })
    expect(wrote.text).toBe("plain wrote")
    expect(s.approvals.requests[0]?.reason).toBe("Plain: Write q?")
    expect(calls).toEqual(["read p", "write q"])
  })

  it("runs an allowed tool as the Workspace's account, in the calling session's directory", async () => {
    const s = await workspaceSetup()
    await s.enable()
    await s.connectionStore.assign(w1, "conn-a", true)
    const reply = await s.call("kid", "wiki_search", { account: "ann@acme.test", query: "x" })
    expect(reply.text).toBe("search ran")
    expect(s.calls).toEqual([
      {
        tool: "search",
        subject: "workspace:w1",
        account: "ann@acme.test",
        workspace: "/src/kid",
        trigger: "call",
        snapshot: undefined,
      },
    ])
    expect(s.actions.rows.size).toBe(0)
    expect(s.notices).toEqual([])
  })

  it("use a tool's Workspace default in the may-ask note", async () => {
    const s = await workspaceSetup()
    const { tool } = connectorTools()
    const mirror: SharedConnector = {
      id: "mirror",
      name: "Mirror",
      subjects: ["bot", "workspace"],
      sessions: "main",
      connections: { kind: "oauth", provider: "acme", scopes: ["wiki"] },
      tools: [
        tool({
          name: "upload",
          description: "Upload a file.",
          parameters: {},
          permission: { bot: "allow", workspace: "ask" },
          preview: () => ({ title: "Upload?", fields: [] }),
          execute: async () => ({ text: "uploaded" }),
        }),
        tool({
          name: "list",
          description: "List files.",
          parameters: {},
          permission: { bot: "ask", workspace: "allow" },
          preview: () => ({ title: "List?", fields: [] }),
          execute: async () => ({ text: "listed" }),
        }),
      ],
    }
    s.catalog.register(mirror)
    await s.settings.configure(w1, mirror, { enabled: true, values: {} })
    const byName = new Map(s.surface.offers().map((offer) => [offer.name, offer.description]))
    expect(byName.get("mirror_upload")).toBe(
      "Upload a file. (Mirror) Before it runs, it may ask the user for approval.",
    )
    expect(byName.get("mirror_list")).toBe("List files. (Mirror)")
  })

  it("lists only the accounts granted to the Workspace", async () => {
    const s = await workspaceSetup()
    await s.enable()
    await s.connectionStore.assign(w1, "conn-a", true)
    await s.connectionStore.assign(workspaceSubject("w2"), "conn-b", true)
    const reply = await s.call("dev", "wiki_accounts", {})
    expect(reply.text).toBe(
      'Wiki accounts of this Workspace (pass one as "account"):\n- ann@acme.test',
    )
  })

  it("refuses an account of another Workspace or of a bot", async () => {
    const s = await workspaceSetup()
    await s.enable()
    await s.connectionStore.assign(w1, "conn-a", true)
    await s.connectionStore.assign(workspaceSubject("w2"), "conn-b", true)
    await expect(
      s.call("dev", "wiki_search", { account: "bob@acme.test", query: "x" }),
    ).rejects.toThrow('no account "bob@acme.test" of this Workspace; its accounts: ann@acme.test')
    expect(s.calls).toEqual([])
  })

  it("keep the accounts of a bot and of a Workspace apart", async () => {
    const s = await workspaceSetup()
    await s.enable()
    await s.connectionStore.assign(botSubject("b1"), "conn-a", true)
    await expect(
      s.call("dev", "wiki_search", { account: "ann@acme.test", query: "x" }),
    ).rejects.toThrow(
      "this Workspace has no Wiki account; the user assigns one in the Workspace's settings in dsh-bots",
    )
    expect(s.calls).toEqual([])
    await s.connectionStore.assign(w1, "conn-b", true)
    const wiki = s.catalog.get("wiki")
    if (wiki === undefined) throw new Error("no wiki")
    expect(s.accounts.resolve(botSubject("b1"), wiki, "bob@acme.test")).toEqual({
      ok: false,
      reason: 'no account "bob@acme.test" of this bot; its accounts: ann@acme.test',
    })
  })

  it("does nothing when the tool is disallowed, the connector is off or the session left the Workspace", async () => {
    const s = await workspaceSetup()
    await s.enable()
    await s.connectionStore.assign(w1, "conn-a", true)
    await s.permissions.set(w1, {
      connectorId: "wiki",
      tool: "search",
      permission: "disallow",
      connectionId: "conn-a",
    })
    await expect(
      s.call("dev", "wiki_search", { account: "ann@acme.test", query: "x" }),
    ).rejects.toThrow("wiki_search is not available in this Workspace now")
    await s.permissions.set(w1, {
      connectorId: "wiki",
      tool: "search",
      permission: null,
      connectionId: "conn-a",
    })
    await s.connectionStore.assign(w1, "conn-b", true)
    await s.permissions.set(w1, {
      connectorId: "wiki",
      tool: "search",
      permission: "disallow",
      connectionId: "conn-b",
    })
    await expect(
      s.call("dev", "wiki_search", { account: "bob@acme.test", query: "x" }),
    ).rejects.toThrow(
      "wiki_search is not available in this Workspace as bob@acme.test: the user disallowed it for that account in the Workspace's settings in dsh-bots",
    )
    const wiki = s.catalog.get("wiki")
    if (wiki === undefined) throw new Error("no wiki")
    await s.settings.configure(w1, wiki, { enabled: false, values: {} })
    await expect(
      s.call("dev", "wiki_search", { account: "ann@acme.test", query: "x" }),
    ).rejects.toThrow("wiki_search is not available in this Workspace now")
    await expect(
      s.call("loose", "wiki_search", { account: "ann@acme.test", query: "x" }),
    ).rejects.toThrow("wiki_search works only in the sessions of a Workspace that has it turned on")
    expect(s.calls).toEqual([])
    expect(s.actions.rows.size).toBe(0)
    expect(s.notices).toEqual([])
  })

  it("runs a tool the user allowed without asking", async () => {
    const s = await workspaceSetup()
    await s.enable()
    await s.connectionStore.assign(w1, "conn-a", true)
    await s.permissions.set(w1, { connectorId: "wiki", tool: "edit", permission: "allow" })
    await expect(
      s.call("dev", "wiki_edit", { account: "ann@acme.test", page: "p" }),
    ).resolves.toMatchObject({ text: "edit ran" })
    expect(s.calls.map((entry) => entry.tool)).toEqual(["edit"])
    expect(s.approvals.requests).toEqual([])
    expect(s.actions.rows.size).toBe(0)
  })

  it("checks the arguments before anything runs", async () => {
    const s = await workspaceSetup()
    await s.enable()
    await s.connectionStore.assign(w1, "conn-a", true)
    await expect(s.call("dev", "wiki_search", { account: "ann@acme.test" })).rejects.toThrow(
      /^invalid arguments/,
    )
    expect(s.calls).toEqual([])
  })
})

describe("Workspace connector tools: approval in the session", () => {
  it("asks the user and runs the tool only after they allow it", async () => {
    const s = await workspaceSetup()
    await s.enable()
    await s.connectionStore.assign(w1, "conn-a", true)
    const reply = await s.call("dev", "wiki_edit", { account: "ann@acme.test", page: "p" })
    expect(reply.text).toBe("edit ran")
    expect(s.approvals.requests).toEqual([
      expect.objectContaining({
        toolName: "wiki_edit",
        callId: "call-1",
        reason: "Wiki as ann@acme.test: Edit p at revision 7?",
      }),
    ])
    expect(s.calls).toEqual([
      {
        tool: "edit",
        subject: "workspace:w1",
        account: "ann@acme.test",
        workspace: "/src/dev",
        trigger: "approval",
        actionId: "approval-1",
        snapshot: { page: "p", revision: 7 },
      },
    ])
    expect(s.actions.rows.size).toBe(0)
    expect(s.notices).toEqual([])
  })

  it("gives every call its own action id and its own call id", async () => {
    const s = await workspaceSetup()
    await s.enable()
    await s.connectionStore.assign(w1, "conn-a", true)
    await s.call("dev", "wiki_edit", { account: "ann@acme.test", page: "p" }, "call-1")
    await s.call("dev", "wiki_edit", { account: "ann@acme.test", page: "q" }, "call-2")
    expect(s.calls.map((entry) => entry.actionId)).toEqual(["approval-1", "approval-2"])
    expect(s.approvals.requests.map((request) => request.callId)).toEqual(["call-1", "call-2"])
    expect(s.log.filter((line) => line.includes("connector approval"))).toEqual([
      `bot-core: connector approval "approval-1" asked for wiki_edit in call call-1: Wiki as ann@acme.test: Edit p at revision 7?. The answer was allowed-once.`,
      `bot-core: connector approval "approval-2" asked for wiki_edit in call call-2: Wiki as ann@acme.test: Edit q at revision 7?. The answer was allowed-once.`,
    ])
  })

  it("asks again with a new action id after the user refused", async () => {
    const s = await workspaceSetup()
    await s.enable()
    await s.connectionStore.assign(w1, "conn-a", true)
    s.approvals.outcome = "rejected"
    const refused = await s.call("dev", "wiki_edit", { account: "ann@acme.test", page: "p" })
    expect(refused.data).toEqual({ status: "not-run", reason: "rejected" })
    s.approvals.outcome = "allowed-once"
    await s.call("dev", "wiki_edit", { account: "ann@acme.test", page: "p" })
    expect(s.approvals.requests).toHaveLength(2)
    expect(s.calls.map((entry) => entry.actionId)).toEqual(["approval-2"])
  })

  it("runs nothing and says why when the user does not allow it", async () => {
    const s = await workspaceSetup()
    await s.enable()
    await s.connectionStore.assign(w1, "conn-a", true)
    s.approvals.outcome = "rejected"
    await expect(
      s.call("dev", "wiki_edit", { account: "ann@acme.test", page: "p" }),
    ).resolves.toEqual({
      text: "wiki_edit did not run: it needs the user's approval, and the user did not give it. Approval prompts may be turned off in this session.",
      data: { status: "not-run", reason: "rejected" },
    })
    s.approvals.outcome = "cancelled"
    await expect(
      s.call("dev", "wiki_edit", { account: "ann@acme.test", page: "p" }),
    ).resolves.toMatchObject({ data: { status: "not-run", reason: "cancelled" } })
    s.approvals.outcome = "unavailable"
    await expect(
      s.call("dev", "wiki_edit", { account: "ann@acme.test", page: "p" }),
    ).resolves.toMatchObject({ data: { status: "not-run", reason: "unavailable" } })
    expect(s.calls).toEqual([])
    expect(s.actions.rows.size).toBe(0)
    expect(s.notices).toEqual([])
  })

  it("stops after the approval when the tool's recheck refuses", async () => {
    const s = await workspaceSetup()
    await s.enable()
    await s.connectionStore.assign(w1, "conn-a", true)
    await expect(
      s.call("dev", "wiki_edit", { account: "ann@acme.test", page: "gone" }),
    ).rejects.toThrow("the page is gone")
    expect(s.calls).toEqual([])
  })

  it("runs nothing when the tool lost its permission while the user decided", async () => {
    const s = await workspaceSetup()
    await s.enable()
    await s.connectionStore.assign(w1, "conn-a", true)
    await s.connectionStore.assign(w1, "conn-b", true)
    s.approvals.whileDeciding = async () => {
      await s.permissions.set(w1, {
        connectorId: "wiki",
        tool: "edit",
        permission: "disallow",
        connectionId: "conn-a",
      })
    }
    await expect(
      s.call("dev", "wiki_edit", { account: "ann@acme.test", page: "p" }),
    ).rejects.toThrow(
      "wiki_edit is not available in this Workspace as ann@acme.test: the user disallowed it for that account in the Workspace's settings in dsh-bots",
    )
    expect(s.calls).toEqual([])
  })

  it("runs nothing when the connector was turned off while the user decided", async () => {
    const s = await workspaceSetup()
    await s.enable()
    await s.connectionStore.assign(w1, "conn-a", true)
    s.approvals.whileDeciding = async () => {
      const wiki = s.catalog.get("wiki")
      if (wiki === undefined) throw new Error("no wiki")
      await s.settings.configure(w1, wiki, { enabled: false, values: {} })
    }
    await expect(
      s.call("dev", "wiki_edit", { account: "ann@acme.test", page: "p" }),
    ).rejects.toThrow("wiki_edit is not available in this Workspace now")
    expect(s.calls).toEqual([])
  })

  it("runs nothing when the Workspace lost its account while the user decided", async () => {
    const s = await workspaceSetup()
    await s.enable()
    await s.connectionStore.assign(w1, "conn-a", true)
    s.approvals.whileDeciding = async () => {
      await s.connectionStore.assign(w1, "conn-a", false)
    }
    await expect(
      s.call("dev", "wiki_edit", { account: "ann@acme.test", page: "p" }),
    ).rejects.toThrow("the account it was made as is no longer assigned to this Workspace")
    expect(s.calls).toEqual([])
  })

  it("runs nothing when the account cannot be used any more while the user decided", async () => {
    const s = await workspaceSetup()
    await s.enable()
    await s.connectionStore.assign(w1, "conn-a", true)
    s.approvals.whileDeciding = async () => {
      await s.connectionStore.put({ ...connection("conn-a", "ann"), status: "revoked" })
    }
    await expect(
      s.call("dev", "wiki_edit", { account: "ann@acme.test", page: "p" }),
    ).rejects.toThrow(
      "the access of the account ann@acme.test was revoked; the user must sign it in again in the bot's Connectors settings (revoked)",
    )
    expect(s.calls).toEqual([])
  })

  it("uses the account it asked about, not another one with the same email", async () => {
    const s = await workspaceSetup()
    await s.enable()
    await s.connectionStore.assign(w1, "conn-a", true)
    s.approvals.whileDeciding = async () => {
      await s.connectionStore.put(connection("conn-d", "ann"))
      await s.connectionStore.assign(w1, "conn-d", true)
      await s.connectionStore.remove("conn-a")
    }
    await expect(
      s.call("dev", "wiki_edit", { account: "ann@acme.test", page: "p" }),
    ).rejects.toThrow("the account it was made as is no longer assigned to this Workspace")
    expect(s.calls).toEqual([])
  })

  it("runs nothing when the session moved to another Workspace while the user decided", async () => {
    const s = await workspaceSetup()
    await s.enable()
    await s.connectionStore.assign(w1, "conn-a", true)
    s.approvals.whileDeciding = async () => {
      s.move("dev", "w2")
    }
    await expect(
      s.call("dev", "wiki_edit", { account: "ann@acme.test", page: "p" }),
    ).rejects.toThrow("wiki_edit is not available in this Workspace now")
    expect(s.calls).toEqual([])
  })

  it("runs nothing when the tool was registered again while the user decided", async () => {
    const s = await workspaceSetup()
    await s.enable()
    await s.connectionStore.assign(w1, "conn-a", true)
    s.approvals.whileDeciding = async () => {
      s.registerWikiAgain()
    }
    await expect(
      s.call("dev", "wiki_edit", { account: "ann@acme.test", page: "p" }),
    ).rejects.toThrow("wiki_edit is not available in this Workspace now")
    expect(s.calls).toEqual([])
  })

  it("runs nothing when the call was aborted after the user answered", async () => {
    const s = await workspaceSetup()
    await s.enable()
    await s.connectionStore.assign(w1, "conn-a", true)
    const control = new AbortController()
    s.approvals.whileDeciding = async () => {
      control.abort()
    }
    await expect(
      s.call("dev", "wiki_edit", { account: "ann@acme.test", page: "p" }, "call-1", control.signal),
    ).rejects.toMatchObject({ name: "AbortError" })
    expect(s.calls).toEqual([])
  })

  it("does not hold its exclusive turn while the user decides", async () => {
    const track = trackingExclusive()
    const s = await workspaceSetup({ exclusive: track.runs })
    const { tool } = connectorTools()
    const gate: SharedConnector = {
      id: "gate",
      name: "Gate",
      subjects: ["bot", "workspace"],
      sessions: "main",
      connections: { kind: "oauth", provider: "acme", scopes: ["gate"] },
      tools: [
        tool({
          name: "write",
          description: "Write a page.",
          parameters: { page: { type: "string", required: true } },
          permission: "ask",
          exclusive: "one",
          preview: (args) => ({ title: `Write ${args.page}?`, fields: [] }),
          execute: async () => ({ text: "written" }),
        }),
      ],
    }
    s.catalog.register(gate)
    await s.settings.configure(w1, gate, { enabled: true, values: {} })
    await s.connectionStore.put({ ...connection("conn-c", "cy"), services: ["gate"] })
    await s.connectionStore.assign(w1, "conn-c", true)
    let release = () => {}
    const deciding = new Promise<void>((resolve) => {
      release = resolve
    })
    s.approvals.whileDeciding = () => deciding
    const first = s.call("dev", "gate_write", { account: "cy@acme.test", page: "a" })
    const second = s.call("dev", "gate_write", { account: "cy@acme.test", page: "b" })
    await vi.waitFor(() => expect(s.approvals.requests).toHaveLength(2))
    expect(track.log).toEqual([])
    release()
    await Promise.all([first, second])
    expect(track.peak()).toBe(1)
    expect(track.log).toEqual(["enter", "exit", "enter", "exit"])
  })

  it("fails clearly when this DSH has no approval service", async () => {
    const s = await workspaceSetup({ approvals: null })
    await s.enable()
    await s.connectionStore.assign(w1, "conn-a", true)
    await expect(
      s.call("dev", "wiki_edit", { account: "ann@acme.test", page: "p" }),
    ).rejects.toThrow(
      "wiki_edit needs the user's approval before it runs, but this DeepSeek Harness has no approval service, so it did not run.",
    )
    expect(s.calls).toEqual([])
  })
})

describe("Workspace connector tools: registration", () => {
  it("registers one Host tool per offer, re-registers it when its description changes, and asks the runner before it offers it", async () => {
    const s = await workspaceSetup()
    const registered = new Map<
      string,
      { definition: ToolDefinition; available: (agent: Agent) => boolean }
    >()
    const log: string[] = []
    let refreshed = 0
    const off = registerWorkspaceConnectorTools(
      {
        register(definition, available) {
          log.push(`register ${definition.name}`)
          registered.set(definition.name, { definition, available })
          return () => {
            log.push(`dispose ${definition.name}`)
            registered.delete(definition.name)
          }
        },
        refreshAll() {
          refreshed += 1
        },
      },
      s.surface,
      s.runner,
    )
    expect([...registered.keys()]).toEqual([
      "wiki_search",
      "wiki_edit",
      "wiki_purge",
      "wiki_accounts",
    ])
    expect(refreshed).toBeGreaterThan(0)
    const search = registered.get("wiki_search")
    expect(search?.available({ id: "dev" } as never)).toBe(false)
    await s.enable()
    await s.connectionStore.assign(w1, "conn-a", true)
    expect(search?.available({ id: "dev" } as never)).toBe(true)
    const result = await search?.definition.execute({ account: "ann@acme.test", query: "x" }, {
      agent: { id: "dev" },
      signal: new AbortController().signal,
    } as never)
    expect(result).toMatchObject({ text: "search ran", data: { status: "done", result: null } })
    log.length = 0
    await s.permissions.set(w1, { connectorId: "wiki", tool: "search", permission: "ask" })
    expect(log).toEqual(["dispose wiki_search", "register wiki_search"])
    off()
    expect(registered.size).toBe(0)
  })
})
