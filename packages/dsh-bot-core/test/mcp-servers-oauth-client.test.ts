import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { ConnectionsFeed } from "../src/client/connections-model"
import { ConnectionFields } from "../src/client/mcp-servers/ConnectionFields"
import { EMPTY_SERVER_DRAFT, type McpConnectionDraft } from "../src/client/mcp-servers/draft"
import type { McpServersState } from "../src/client/mcp-servers/feed"
import { McpServersSection } from "../src/client/mcp-servers/McpServersSection"
import { mcpServerDetail } from "../src/client/mcp-servers/pages"
import { constant } from "../src/client/observable"
import type {
  BotConnectionsSnapshot,
  ConnectionView,
  OAuthClientView,
} from "../src/shared/connections"
import type { McpServerProblem } from "../src/shared/mcp-servers"
import { t } from "./support/client"
import { idleConnections } from "./support/connectors-client"
import {
  AUTH_SERVER_TEXT,
  oauthAccount,
  oauthProvider,
  oauthServer,
  URL_TEXT,
} from "./support/mcp-servers"
import { fakeFeed, ready } from "./support/mcp-servers-client"

const registered: OAuthClientView = {
  kind: "registered",
  clientId: "client-1",
  secretSet: false,
  configured: true,
}

const connectionsWith = (
  client: OAuthClientView,
  accounts: ConnectionView[] = [oauthAccount],
): ConnectionsFeed => {
  const snapshot: BotConnectionsSnapshot = {
    providers: [oauthProvider(client)],
    connections: accounts,
    attempts: [],
    removals: [],
  }
  return { ...idleConnections(), getSnapshot: () => ({ status: "ready", snapshot }) }
}

const render = (state: McpServersState, connections: ConnectionsFeed) =>
  renderToStaticMarkup(
    createElement(McpServersSection, {
      t,
      page: { detail: mcpServerDetail("notes"), open: vi.fn(), replace() {}, back: vi.fn() },
      close: () => {},
      confirm: async () => true,
      mcpServers: fakeFeed(state),
      connections,
      loadBots: constant([]),
      text: (value) => value.en,
    }),
  )

const fields = (change: Partial<McpConnectionDraft> = {}) =>
  renderToStaticMarkup(
    createElement(ConnectionFields, {
      t,
      draft: { ...EMPTY_SERVER_DRAFT, url: URL_TEXT, auth: "oauth", ...change },
      busy: false,
      onChange: () => {},
    }),
  )

describe("the OAuth fields", () => {
  it("asks for the scopes, one per line, and no header", () => {
    const html = fields({ scopes: "notes:read\nnotes:write" })
    expect(html).toContain("mcp.auth.oauth")
    expect(html).toContain('data-dshb-mcp-field="scopes"')
    expect(html).toContain("notes:read\nnotes:write")
    expect(html).not.toContain('data-dshb-mcp-field="header"')
    expect(fields({ auth: "header" })).not.toContain('data-dshb-mcp-field="scopes"')
  })

  it("shows a wrong scope on its row in red", () => {
    const html = fields({ scopes: "notes read" })
    expect(html).toContain("mcp.block.scope-format(notes read)")
    expect(fields()).not.toContain("mcp.block.")
  })
})

describe("the page of an OAuth server", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  const stubPage = () => {
    vi.stubGlobal("window", { location: { origin: "http://dsh" } })
    vi.stubGlobal("navigator", { clipboard: { writeText: async () => {} } })
  }

  it("shows OAuth and its scopes as the auth", () => {
    const html = render(
      ready([oauthServer({ auth: { kind: "oauth", scopes: ["notes:read"] } })]),
      connectionsWith(registered),
    )
    expect(html).toContain("mcp.auth.oauth.value(notes:read)")
  })

  it("shows the authorization server with Read again and a registered client with Register again", () => {
    stubPage()
    const html = render(ready([oauthServer()]), connectionsWith(registered))
    expect(html).toContain('data-dshb-mcp-oauth="notes"')
    expect(html).toContain("mcp.oauth.group")
    expect(html).toContain(AUTH_SERVER_TEXT)
    expect(html).toContain('data-dshb-mcp-oauth-discover=""')
    expect(html).toContain("mcp.oauth.discover")
    expect(html).toContain('data-dshb-mcp-oauth-registered="on"')
    expect(html).toContain("oauth.registered")
    expect(html).toContain('data-dshb-mcp-oauth-register=""')
    expect(html).toContain("mcp.oauth.reregister")
    expect(html).not.toContain("data-dshb-oauth-client")
    expect(html).not.toContain("data-dshb-oauth-redirect")
    const fresh = render(
      ready([oauthServer()]),
      connectionsWith({ kind: "registered", secretSet: false, configured: false }),
    )
    expect(fresh).toContain('data-dshb-mcp-oauth-registered="off"')
    expect(fresh).toContain("oauth.notRegistered")
    expect(fresh).toContain("mcp.oauth.register")
    expect(fresh).not.toContain("mcp.oauth.reregister")
  })

  it("asks for the client by hand when the server cannot register one", () => {
    stubPage()
    const html = render(
      ready([oauthServer()]),
      connectionsWith({ kind: "configured", clientId: "id", secretSet: true, configured: true }),
    )
    expect(html).toContain("http://dsh/bot-core/oauth/callback")
    expect(html).toContain("data-dshb-oauth-copy")
    expect(html).toMatch(/<input[^>]*data-dshb-oauth-client=""[^>]*value="id"/)
    expect(html).toContain('data-dshb-secret="set"')
    expect(html).not.toContain("data-dshb-mcp-oauth-registered")
  })

  it("has no authorization server group without OAuth", () => {
    const html = render(
      ready([oauthServer({ auth: { kind: "header", header: { kind: "bearer" } } })]),
      connectionsWith(registered),
    )
    expect(html).not.toContain("data-dshb-mcp-oauth=")
  })

  it("lists the named accounts and adds one without a bot, even before the client is registered", () => {
    stubPage()
    const html = render(
      ready([oauthServer()]),
      connectionsWith({ kind: "registered", secretSet: false, configured: false }),
    )
    expect(html).toContain('data-dshb-connections="mcp-notes"')
    expect(html).toContain("office")
    expect(html).toContain('data-dshb-connections-add=""')
  })

  it("loads the tools with an OAuth account", () => {
    stubPage()
    const html = render(ready([oauthServer()]), connectionsWith(registered))
    expect(html).toContain('data-dshb-mcp-load=""')
    expect(html).toContain('data-dshb-mcp-account=""')
    expect(html).toContain("mcp.tools.load")
    const empty = render(ready([oauthServer()]), connectionsWith(registered, []))
    expect(empty).toContain("mcp.tools.noAccount")
  })

  it("shows each problem once, in the group it is about", () => {
    stubPage()
    const shown = (problem: McpServerProblem) => {
      const html = render(ready([oauthServer({ problem })]), connectionsWith(registered))
      return {
        oauth: /data-dshb-mcp-oauth-problem=""[^>]*><p[^>]*>here/.test(html),
        tools: /data-dshb-mcp-problem=""[^>]*><p[^>]*>here/.test(html),
        connector: /data-dshb-mcp-connector-problem=""[^>]*><p[^>]*>here/.test(html),
        count: html.split("here").length - 1,
      }
    }
    expect(shown({ topic: "authorization", en: "here", ja: "ここ" })).toEqual({
      oauth: true,
      tools: false,
      connector: false,
      count: 1,
    })
    expect(shown({ topic: "tools", en: "here", ja: "ここ" })).toEqual({
      oauth: false,
      tools: true,
      connector: false,
      count: 1,
    })
    expect(shown({ topic: "connector", en: "here", ja: "ここ" })).toEqual({
      oauth: false,
      tools: false,
      connector: true,
      count: 1,
    })
  })
})
