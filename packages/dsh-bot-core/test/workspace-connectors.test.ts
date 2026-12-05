import type { ToolDefinition, ToolRegistrationOptions } from "@deepseek-ai/dsh-tools"
import { describe, expect, it } from "vitest"
import { connectorTools } from "../src/connector-contract"
import type { SharedConnector } from "../src/contract"
import { createExclusiveRuns } from "../src/host/connectors/exclusive"
import { createWorkspaceConnectorRunner } from "../src/host/workspace-connectors/runner"
import { createWorkspaceConnectorSurface } from "../src/host/workspace-connectors/surface"
import { registerWorkspaceConnectorTools } from "../src/host/workspace-connectors/tools"
import { botSubject, workspaceSubject } from "../src/shared/connectors"
import { brokerSetup } from "./connectors-support"
import {
  connection,
  deskConnector,
  type WikiCall,
  wikiConnector,
} from "./support/workspace-connectors"

const w1 = workspaceSubject("w1")

type Link = { readonly kind: "root" } | { readonly kind: "subagent"; readonly parent?: string }

async function workspaceSetup() {
  const calls: WikiCall[] = []
  const setup = brokerSetup({
    workspaceFiles: (sessionId) => ({
      workspace: `/src/${sessionId}`,
      readFile: async (path) => new TextEncoder().encode(path),
    }),
  })
  setup.catalog.register(wikiConnector(calls))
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
    subscribeAccounts: (listener) => setup.connectionStore.subscribe(listener),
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
    exclusive: createExclusiveRuns(),
  })
  const enable = async (workspace = w1) => {
    const wiki = setup.catalog.get("wiki")
    if (wiki === undefined) throw new Error("no wiki")
    await setup.settings.configure(workspace, wiki, { enabled: true, values: {} })
  }
  const call = (agentId: string, name: string, args: object) =>
    runner.call({ agentId, name, args: args as never }, new AbortController().signal)
  return {
    ...setup,
    calls,
    surface,
    runner,
    enable,
    call,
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
  it("runs an allowed tool as the Workspace's account, in the calling session's directory", async () => {
    const s = await workspaceSetup()
    await s.enable()
    await s.connectionStore.assign(w1, "conn-a", true)
    const reply = await s.call("kid", "wiki_search", { account: "ann@acme.test", query: "x" })
    expect(reply.text).toBe("search ran")
    expect(s.calls).toEqual([
      { tool: "search", subject: "workspace:w1", account: "ann@acme.test", workspace: "/src/kid" },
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

  it("refuses a tool that asks first, because approval in a Workspace is not there yet", async () => {
    const s = await workspaceSetup()
    await s.enable()
    await s.connectionStore.assign(w1, "conn-a", true)
    await expect(
      s.call("dev", "wiki_edit", { account: "ann@acme.test", page: "p" }),
    ).rejects.toThrow(
      "wiki_edit needs the user's approval before it runs, and approval in Workspace sessions is not available yet, so it did not run. The user can set this tool to Allow for this Workspace in the Workspace's settings in dsh-bots.",
    )
    await s.permissions.set(w1, { connectorId: "wiki", tool: "edit", permission: "allow" })
    await expect(
      s.call("dev", "wiki_edit", { account: "ann@acme.test", page: "p" }),
    ).resolves.toMatchObject({ text: "edit ran" })
    expect(s.calls.map((entry) => entry.tool)).toEqual(["edit"])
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

describe("Workspace connector tools: registration", () => {
  it("registers one Host tool per offer, re-registers it when its description changes, and asks the runner in when", async () => {
    const s = await workspaceSetup()
    const registered = new Map<
      string,
      { definition: ToolDefinition; options: ToolRegistrationOptions }
    >()
    const log: string[] = []
    const off = registerWorkspaceConnectorTools(
      {
        register(definition, options = {}) {
          log.push(`register ${definition.name}`)
          registered.set(definition.name, { definition, options })
          return () => {
            log.push(`dispose ${definition.name}`)
            registered.delete(definition.name)
          }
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
    const search = registered.get("wiki_search")
    expect(search?.options.when?.({ agent: { id: "dev" } } as never)).toBe(false)
    await s.enable()
    await s.connectionStore.assign(w1, "conn-a", true)
    expect(search?.options.when?.({ agent: { id: "dev" } } as never)).toBe(true)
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
