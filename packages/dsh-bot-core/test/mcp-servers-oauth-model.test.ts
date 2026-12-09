import { describe, expect, it, vi } from "vitest"
import { addAccountBlocked, signInRequestOf } from "../src/client/accounts/add-account"
import { clientRegisters, providerReady, providerStanding } from "../src/client/connections-view"
import { mcpServerActions } from "../src/client/mcp-servers/actions"
import {
  connectionChangeEffect,
  connectionChangeOf,
  connectionDraftOf,
  createOf,
  EMPTY_SERVER_DRAFT,
  MCP_AUTH_KINDS,
  type McpServerDraft,
  scopesBlock,
  serverDraftBlock,
} from "../src/client/mcp-servers/draft"
import { McpServersError, type McpServersOperations } from "../src/client/mcp-servers/feed"
import { loadPlanOf } from "../src/client/mcp-servers/load"
import { oauthClientLookOf, problemOf } from "../src/client/mcp-servers/oauth"
import { authText, hasAccounts } from "../src/client/mcp-servers/view"
import type { BotConnectionsSnapshot } from "../src/shared/connections"
import { MCP_OAUTH_SCOPE_MAX, MCP_OAUTH_SCOPES_MAX } from "../src/shared/mcp-servers"
import { t } from "./support/client"
import {
  AUTH_SERVER_TEXT,
  oauthAccount,
  oauthProvider,
  oauthServer,
  server,
  URL_TEXT,
} from "./support/mcp-servers"

const filled = (change: Partial<McpServerDraft> = {}): McpServerDraft => ({
  ...EMPTY_SERVER_DRAFT,
  id: "notes",
  name: "Notes",
  url: URL_TEXT,
  auth: "oauth",
  ...change,
})

const registered = { kind: "registered", secretSet: false, configured: false } as const

const snapshotWith = (
  providers: BotConnectionsSnapshot["providers"],
  connections: BotConnectionsSnapshot["connections"] = [],
): BotConnectionsSnapshot => ({ providers, connections, attempts: [], removals: [] })

describe("the OAuth fields of a draft", () => {
  it("offers OAuth after no auth and a header, with no scopes at first", () => {
    expect(MCP_AUTH_KINDS).toEqual(["none", "header", "oauth"])
    expect(EMPTY_SERVER_DRAFT.scopes).toBe("")
  })

  it("sends the scopes one per line and leaves out empty lines and spaces", () => {
    expect(createOf(filled()).auth).toEqual({ kind: "oauth", scopes: [] })
    expect(createOf(filled({ scopes: " notes:read \n\nnotes:write\n" })).auth).toEqual({
      kind: "oauth",
      scopes: ["notes:read", "notes:write"],
    })
    expect(createOf(filled({ transport: "stdio", command: "npx", scopes: "a" })).auth).toEqual({
      kind: "none",
    })
  })

  it("says which scope is wrong, as the Host checks them", () => {
    expect(scopesBlock("")).toBeUndefined()
    expect(scopesBlock("notes read")).toEqual({ kind: "scope-format", name: "notes read" })
    expect(scopesBlock("a\nb\na")).toEqual({ kind: "scope-duplicate", name: "a" })
    const long = "s".repeat(MCP_OAUTH_SCOPE_MAX + 1)
    expect(scopesBlock(long)).toEqual({ kind: "scope-long" })
    const many = Array.from({ length: MCP_OAUTH_SCOPES_MAX + 1 }, (_, index) => `s${index}`)
    expect(scopesBlock(many.join("\n"))).toEqual({ kind: "scopes-many" })
    expect(serverDraftBlock(filled({ scopes: "a b" }), [])).toEqual({
      kind: "scope-format",
      name: "a b",
    })
    expect(serverDraftBlock(filled({ auth: "header", scopes: "a b" }), [])).toBeUndefined()
    expect(serverDraftBlock(filled({ scopes: "notes:read" }), [])).toBeUndefined()
  })

  it("starts a change from the server's scopes and forgets the accounts when the auth changes", () => {
    const current = oauthServer({ auth: { kind: "oauth", scopes: ["a", "b"] } })
    const draft = connectionDraftOf(current)
    expect(draft).toMatchObject({ auth: "oauth", scopes: "a\nb" })
    expect(connectionChangeOf(current, draft)).toEqual({})
    const fewer = connectionChangeOf(current, { ...draft, scopes: "a" })
    expect(fewer).toEqual({ auth: { kind: "oauth", scopes: ["a"] } })
    expect(connectionChangeEffect(current, fewer)).toBe("forget-accounts")
    expect(connectionDraftOf(server())).toMatchObject({ auth: "header", scopes: "" })
  })
})

describe("how an OAuth server is shown", () => {
  it("names OAuth and its scopes", () => {
    expect(authText(t, { kind: "oauth", scopes: [] })).toBe("mcp.auth.oauth")
    expect(authText(t, { kind: "oauth", scopes: ["a", "b"] })).toBe("mcp.auth.oauth.value(a b)")
  })

  it("has accounts and loads the tools with one of them", () => {
    const current = oauthServer()
    expect(hasAccounts(current)).toBe(true)
    expect(loadPlanOf(current, { bots: [], accounts: [oauthAccount] }, {})).toMatchObject({
      place: "account",
      source: { kind: "account", connectionId: "conn-2" },
    })
  })

  it("puts each problem in the group it is about", () => {
    const problem = { topic: "authorization", en: "no", ja: "だめ" } as const
    expect(problemOf(oauthServer({ problem }), "authorization")).toBe(problem)
    expect(problemOf(oauthServer({ problem }), "tools")).toBeUndefined()
    expect(problemOf(oauthServer(), "authorization")).toBeUndefined()
  })
})

describe("the OAuth client of a server", () => {
  it("waits for the accounts, then shows a registered or a configured client", () => {
    expect(oauthClientLookOf(undefined, oauthServer())).toEqual({ kind: "loading" })
    expect(oauthClientLookOf(snapshotWith([]), oauthServer())).toEqual({ kind: "missing" })
    expect(oauthClientLookOf(snapshotWith([oauthProvider(registered)]), oauthServer())).toEqual({
      kind: "registered",
      registered: false,
    })
    const configured = {
      kind: "configured",
      clientId: "id",
      secretSet: true,
      configured: true,
    } as const
    expect(oauthClientLookOf(snapshotWith([oauthProvider(configured)]), oauthServer())).toEqual({
      kind: "configured",
      client: configured,
      callbackPath: "/bot-core/oauth/callback",
    })
  })

  it("is ready for a sign-in when the Host can register the client itself", () => {
    expect(clientRegisters(registered)).toBe(true)
    expect(providerReady(oauthProvider(registered))).toBe(true)
    expect(
      providerReady(oauthProvider({ kind: "configured", secretSet: false, configured: false })),
    ).toBe(false)
    expect(
      providerStanding(
        snapshotWith([oauthProvider(registered)]),
        oauthProvider(registered),
        () => true,
      ),
    ).toEqual({ kind: "none" })
  })

  it("shows the authorization server of the discovery", () => {
    expect(oauthServer().oauth?.authorizationServer).toBe(AUTH_SERVER_TEXT)
  })
})

describe("adding a named OAuth account", () => {
  it("asks for the name and sends the declared service of a draft server", () => {
    const provider = oauthProvider(registered)
    expect(addAccountBlocked(provider, ["notes"], " ")).toBe(true)
    expect(addAccountBlocked(provider, [], "office")).toBe(true)
    expect(addAccountBlocked(provider, ["notes"], "office")).toBe(false)
    expect(signInRequestOf(["notes"], " office ")).toEqual({ services: ["notes"], label: "office" })
    expect(signInRequestOf(["notes"], "")).toEqual({ services: ["notes"] })
  })
})

describe("the OAuth actions", () => {
  const operations = (fail?: Error) => {
    const calls: string[] = []
    const answer = async (call: string) => {
      calls.push(call)
      if (fail !== undefined) throw fail
      return oauthServer()
    }
    const servers = {
      discover: (id: string) => answer(`discover ${id}`),
      registerClient: (id: string, origin: string) => answer(`register ${id} ${origin}`),
    } as Pick<McpServersOperations, "discover" | "registerClient"> as McpServersOperations
    return { calls, servers }
  }
  const actionsWith = (servers: McpServersOperations, fail = vi.fn()) =>
    mcpServerActions({
      t,
      servers,
      origin: () => "https://dsh.example.com",
      confirm: async () => true,
      back: () => {},
      fail,
    })

  it("reads the authorization server again and registers the client with the page's origin", async () => {
    const { calls, servers } = operations()
    const actions = actionsWith(servers)
    await actions.discover("notes")
    await actions.registerClient(oauthServer(), false)
    expect(calls).toEqual(["discover notes", "register notes https://dsh.example.com"])
  })

  it("asks first when it registers a client again, because the accounts must sign in again", async () => {
    const { calls, servers } = operations()
    const asked: string[] = []
    const actionsAnswering = (answer: boolean) =>
      mcpServerActions({
        t,
        servers,
        origin: () => "https://dsh.example.com",
        confirm: async (request) => {
          asked.push(
            `${request.title} | ${request.description} | ${request.confirm} | ${request.tone}`,
          )
          return answer
        },
        back: () => {},
        fail: vi.fn(),
      })
    await actionsAnswering(false).registerClient(oauthServer(), true)
    expect(calls).toEqual([])
    expect(asked).toEqual([
      "mcp.oauth.reregister.title(Notes) | mcp.oauth.reregister.description | mcp.oauth.reregister | danger",
    ])
    await actionsAnswering(true).registerClient(oauthServer(), true)
    expect(calls).toEqual(["register notes https://dsh.example.com"])
  })

  it("leaves a refusal to the server's problem and shows a lost connection", async () => {
    const refused = operations(new McpServersError({ kind: "refused", message: "no" }))
    const fail = vi.fn()
    await actionsWith(refused.servers, fail).discover("notes")
    await actionsWith(refused.servers, fail).registerClient(oauthServer(), false)
    expect(fail).not.toHaveBeenCalledWith(expect.any(String))
    const lost = operations(new McpServersError({ kind: "connection", message: "lost" }))
    const failLost = vi.fn()
    await actionsWith(lost.servers, failLost).discover("notes")
    expect(failLost).toHaveBeenCalledWith(expect.stringContaining("lost"))
  })
})
