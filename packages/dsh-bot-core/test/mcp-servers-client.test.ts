import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
import type { ConnectionsFeed } from "../src/client/connections-model"
import { createGlobalSettingsSections } from "../src/client/global-settings/sections"
import { MCP_SERVERS_EN, MCP_SERVERS_JA } from "../src/client/i18n-mcp-servers"
import { mcpServerActions } from "../src/client/mcp-servers/actions"
import { ConnectionFields } from "../src/client/mcp-servers/ConnectionFields"
import { EMPTY_SERVER_DRAFT, type McpConnectionDraft } from "../src/client/mcp-servers/draft"
import {
  createMcpServersFeed,
  McpServersError,
  type McpServersState,
} from "../src/client/mcp-servers/feed"
import type { McpLoadBot } from "../src/client/mcp-servers/load-bots"
import { McpServersSection } from "../src/client/mcp-servers/McpServersSection"
import { MCP_ADD_DETAIL, mcpServerDetail } from "../src/client/mcp-servers/pages"
import { constant, createStore, type Observable } from "../src/client/observable"
import type { BotCoreRemote, RemoteMount } from "../src/client/remote"
import { followMcpServersSection } from "../src/client/wiring/mcp-servers"
import type {
  BotConnectionsSnapshot,
  ConnectionProviderView,
  CredentialConnectionView,
  SecretConnectionView,
} from "../src/shared/connections"
import type { McpServersSnapshot } from "../src/shared/mcp-servers"
import { t } from "./support/client"
import { idleConnections } from "./support/connectors-client"
import {
  broken,
  echo,
  oauthServer,
  server,
  stdioServer,
  URL_TEXT,
  writeNote,
} from "./support/mcp-servers"
import { fakeFeed, ready, snapshotOf } from "./support/mcp-servers-client"

const provider: ConnectionProviderView = {
  id: "mcp-notes",
  name: "Notes",
  services: [{ connectorId: "notes", name: "Notes", scopes: [] }],
  method: {
    kind: "credential",
    server: { kind: "fixed", url: URL_TEXT },
    fields: [{ key: "token", kind: "secret", label: { en: "Token" }, maxLength: 4096 }],
  },
  identity: "named",
  development: false,
}

const work: CredentialConnectionView = {
  id: "conn-1",
  provider: "mcp-notes",
  method: "credential",
  server: URL_TEXT,
  parameters: {},
  services: ["notes"],
  label: "work",
  account: { subject: "conn-1", displayName: "work" },
  status: "active",
  createdAt: 0,
  authorizedAt: 0,
  bots: [],
}

const connectionsWith = (accounts: CredentialConnectionView[]): ConnectionsFeed => {
  const snapshot: BotConnectionsSnapshot = {
    providers: [provider],
    connections: accounts,
    attempts: [],
    removals: [],
  }
  return { ...idleConnections(), getSnapshot: () => ({ status: "ready", snapshot }) }
}

const render = (
  state: McpServersState,
  detail: string | null = null,
  connections: ConnectionsFeed = connectionsWith([work]),
  loadBots: Observable<readonly McpLoadBot[]> = constant([]),
) =>
  renderToStaticMarkup(
    createElement(McpServersSection, {
      t,
      page: { detail, open: vi.fn(), replace() {}, back: vi.fn() },
      close: () => {},
      confirm: async () => true,
      mcpServers: fakeFeed(state),
      connections,
      loadBots,
      text: (value) => value.en,
    }),
  )

describe("the list of MCP servers", () => {
  it("lists each server with its URL and state, then the add row", () => {
    const html = render(ready([server(), server({ id: "docs", name: "Docs", state: "changed" })]))
    expect(html).toContain('data-dshb-mcp-server="notes"')
    expect(html).toContain('data-dshb-mcp-server="docs"')
    expect(html).toContain(URL_TEXT)
    expect(html).toContain("mcp.state.draft")
    expect(html).toContain("mcp.state.changed")
    expect(html).toContain('data-dshb-mcp-add=""')
    expect(html.indexOf('data-dshb-mcp-server="docs"')).toBeLessThan(
      html.indexOf('data-dshb-mcp-add=""'),
    )
  })

  it("says when the servers are loading or cannot be read", () => {
    expect(render({ status: "loading" })).toContain("mcp.loading")
    expect(
      render({ status: "failed", failure: { kind: "connection", message: "lost" } }),
    ).toContain("mcp.unavailable(lost)")
  })
})

describe("the add page", () => {
  it("offers the id, name, sessions, HTTP or stdio, and no auth, a header or OAuth", () => {
    const html = render(ready([]), MCP_ADD_DETAIL)
    expect(html).toContain('data-dshb-mcp-field="id"')
    expect(html).toContain('data-dshb-mcp-field="name"')
    expect(html).toContain('data-dshb-mcp-field="sessions"')
    expect(html).toContain('data-dshb-mcp-field="url"')
    expect(html).toContain("mcp.transport.http")
    expect(html).toContain("mcp.transport.stdio")
    expect(html).toContain("mcp.auth.none")
    expect(html).toContain("mcp.auth.header")
    expect(html).toContain("mcp.auth.oauth")
    expect(html).toContain("mcp.sessions.main.meaning")
    expect(html).toContain('data-dshb-mcp-save-draft=""')
  })
})

describe("a server's page", () => {
  it("shows the name and sessions to edit and the transport and auth as values", () => {
    const html = render(ready([server()]), mcpServerDetail("notes"))
    expect(html).toContain('data-dshb-mcp-field="name"')
    expect(html).toContain('value="Notes"')
    expect(html).toContain('data-dshb-mcp-field="sessions"')
    expect(html).toContain("mcp.sessions.main.meaning")
    expect(html).toContain("mcp.transport.http")
    expect(html).toContain("mcp.auth.header.bearer.value")
    expect(html).toContain('data-dshb-mcp-change=""')
    expect(html).toContain('data-dshb-mcp-delete=""')
  })

  it("lists the accounts of a header server and none for a server without auth", () => {
    const withAuth = render(ready([server()]), mcpServerDetail("notes"))
    expect(withAuth).toContain('data-dshb-connections="mcp-notes"')
    expect(withAuth).toContain("work")
    const open = render(ready([server({ auth: { kind: "none" } })]), mcpServerDetail("notes"))
    expect(open).not.toContain("data-dshb-connections=")
  })

  it("loads the tools with a chosen account, or on the Host for a server without auth", () => {
    const withAuth = render(ready([server()]), mcpServerDetail("notes"))
    expect(withAuth).toContain('data-dshb-mcp-load=""')
    expect(withAuth).toContain('data-dshb-mcp-account=""')
    const open = render(ready([server({ auth: { kind: "none" } })]), mcpServerDetail("notes"))
    expect(open).toContain('data-dshb-mcp-load=""')
    expect(open).not.toContain('data-dshb-mcp-account=""')
  })

  it("asks for an account first when a header server has none", () => {
    const html = render(ready([server()]), mcpServerDetail("notes"), connectionsWith([]))
    expect(html).toContain("mcp.tools.noAccount")
    expect(html).not.toContain('data-dshb-mcp-account=""')
  })

  it("shows the loaded tools with their permissions, the unusable reason and Save", () => {
    const html = render(
      ready([server({ loaded: [echo, writeNote, broken] })]),
      mcpServerDetail("notes"),
    )
    expect(html).toContain('data-dshb-mcp-tool="echo"')
    expect(html).toContain('data-dshb-mcp-tool="write-note"')
    expect(html).toContain("write_note")
    expect(html).toContain(broken.unusable)
    expect(html).toContain('data-dshb-mcp-tool="broken"')
    expect(html).toContain('data-dshb-mcp-pin=""')
    expect(html).toMatch(/data-checked="" data-disabled="">|data-checked="">/)
    expect(html.match(/data-dshb-mcp-permission=/g)).toHaveLength(2)
  })

  it("lets an active server change its default permissions without Save", () => {
    const html = render(
      ready([server({ state: "active", tools: [echo, writeNote, broken] })]),
      mcpServerDetail("notes"),
    )
    expect(html.match(/data-dshb-mcp-permission=/g)).toHaveLength(2)
    expect(html).not.toContain('data-dshb-mcp-pin=""')
    expect(html).not.toContain('data-dshb-mcp-load=""')
  })

  it("shows what changed and Save for a server whose tools changed", () => {
    const html = render(
      ready([
        server({
          state: "changed",
          tools: [echo],
          loaded: [echo, writeNote],
          differences: [
            { kind: "added", mcpName: "write-note" },
            { kind: "removed", mcpName: "old" },
            { kind: "changed", mcpName: "echo" },
          ],
        }),
      ]),
      mcpServerDetail("notes"),
    )
    expect(html).toContain('data-dshb-mcp-difference="write-note"')
    expect(html).toContain('data-dshb-mcp-difference="old"')
    expect(html).toContain("mcp.difference.added")
    expect(html).toContain("mcp.difference.removed")
    expect(html).toContain("mcp.difference.changed")
    expect(html).toContain('data-dshb-mcp-pin=""')
  })

  it("shows why the tools could not be loaded", () => {
    const html = render(
      ready([
        server({
          problem: { topic: "tools", en: "This URL did not answer: refused", ja: "応答なし" },
        }),
      ]),
      mcpServerDetail("notes"),
    )
    expect(html).toContain("This URL did not answer: refused")
    expect(html).toContain('role="alert"')
  })

  it("goes back to the list when the server is gone", () => {
    const html = render(ready([]), mcpServerDetail("notes"))
    expect(html).toContain('data-dshb-mcp-add=""')
  })
})

const filesProvider: ConnectionProviderView = {
  id: "mcp-files",
  name: "Files",
  services: [{ connectorId: "files", name: "Files", scopes: [] }],
  method: {
    kind: "secret",
    fields: [{ key: "FILES_TOKEN", kind: "secret", label: { en: "FILES_TOKEN" }, maxLength: 8192 }],
  },
  identity: "named",
  development: false,
}

const secretAccount = (id: string, bots: string[]): SecretConnectionView => ({
  id,
  provider: "mcp-files",
  method: "secret",
  services: ["files"],
  label: id,
  account: { subject: id, displayName: id },
  status: "active",
  createdAt: 0,
  authorizedAt: 0,
  bots,
})

const filesConnections = (accounts: SecretConnectionView[]): ConnectionsFeed => {
  const snapshot: BotConnectionsSnapshot = {
    providers: [filesProvider],
    connections: accounts,
    attempts: [],
    removals: [],
  }
  return { ...idleConnections(), getSnapshot: () => ({ status: "ready", snapshot }) }
}

const filesAccounts = filesConnections([
  secretAccount("work-files", ["bo"]),
  secretAccount("home-files", ["ada"]),
])

const readyBots = constant<readonly McpLoadBot[]>([
  { id: "ada", name: "Ada" },
  { id: "bo", name: "Bo" },
])

const noAccountEnv = stdioServer({
  transport: { kind: "stdio", command: "uvx", args: [], env: {}, accountEnv: [] },
})

describe("the fields of a stdio server", () => {
  const fields = (change: Partial<McpConnectionDraft> = {}) =>
    renderToStaticMarkup(
      createElement(ConnectionFields, {
        t,
        draft: { ...EMPTY_SERVER_DRAFT, transport: "stdio", command: "npx", ...change },
        busy: false,
        onChange: () => {},
      }),
    )

  it("asks for the command, arguments, working directory, environment, account variables and setup, and no auth", () => {
    const html = fields()
    for (const field of ["command", "args", "cwd", "env", "accountEnv", "setup"]) {
      expect(html).toContain(`data-dshb-mcp-field="${field}"`)
    }
    expect(html).not.toContain('data-dshb-mcp-field="url"')
    expect(html).not.toContain('data-dshb-mcp-field="auth"')
    expect(html.match(/<textarea/g)).toHaveLength(4)
  })

  it("shows a wrong value on its own row in red", () => {
    const html = fields({ env: "MODE", accountEnv: "files-token" })
    expect(html).toMatch(/data-tone="danger">mcp\.block\.env-format</)
    expect(html).toMatch(/data-tone="danger">mcp\.block\.account-env-name\(files-token\)</)
    expect(html).toContain('aria-invalid="true"')
  })

  it("leaves a missing command to the form's note", () => {
    expect(fields({ command: "" })).not.toContain("mcp.block.command-empty")
  })
})

describe("a stdio server's page", () => {
  it("shows the command, no auth, and the accounts of its account variables", () => {
    const html = render(ready([stdioServer()]), mcpServerDetail("files"), filesAccounts, readyBots)
    expect(html).toContain("mcp.transport.stdio")
    expect(html).toContain("npx")
    expect(html).not.toContain("mcp.field.auth")
    expect(html).toContain('data-dshb-connections="mcp-files"')
    expect(html).toContain('data-dshb-mcp-change=""')
  })

  it("loads the tools in a bot whose VM runs, with an account assigned to that bot", () => {
    const html = render(
      ready([stdioServer({ state: "changed" })]),
      mcpServerDetail("files"),
      filesAccounts,
      readyBots,
    )
    expect(html).toContain('data-dshb-mcp-bot=""')
    expect(html).toContain(">Ada</option>")
    expect(html).toContain(">Bo</option>")
    expect(html).toContain('data-dshb-mcp-account=""')
    expect(html).toContain(">home-files</option>")
    expect(html).not.toContain(">work-files</option>")
    expect(html).not.toMatch(
      /data-dshb-mcp-load=""[^>]*disabled|disabled=""[^>]*data-dshb-mcp-load=""/,
    )
  })

  it("lists every account of a draft server, assigned to the bot or not", () => {
    const html = render(ready([stdioServer()]), mcpServerDetail("files"), filesAccounts, readyBots)
    expect(html).toContain(">home-files</option>")
    expect(html).toContain(">work-files</option>")
    expect(html).not.toContain("mcp.tools.noBotAccount")
  })

  it("says when no bot's VM runs", () => {
    const html = render(ready([stdioServer()]), mcpServerDetail("files"), filesAccounts)
    expect(html).toContain("mcp.tools.noBot")
    expect(html).not.toContain('data-dshb-mcp-bot=""')
    expect(html).toMatch(/disabled=""[^>]*data-dshb-mcp-load=""/)
  })

  it("says when the chosen bot has no account of the server", () => {
    const html = render(
      ready([stdioServer({ state: "changed" })]),
      mcpServerDetail("files"),
      filesConnections([secretAccount("work-files", ["bo"])]),
      constant<readonly McpLoadBot[]>([{ id: "ada", name: "Ada" }]),
    )
    expect(html).toContain("mcp.tools.noBotAccount")
    expect(html).toContain('data-dshb-mcp-bot=""')
    expect(html).not.toContain('data-dshb-mcp-account=""')
  })

  it("has no accounts and no account choice without account variables", () => {
    const html = render(ready([noAccountEnv]), mcpServerDetail("files"), filesAccounts, readyBots)
    expect(html).toContain("uvx")
    expect(html).not.toContain("data-dshb-connections=")
    expect(html).toContain('data-dshb-mcp-bot=""')
    expect(html).not.toContain('data-dshb-mcp-account=""')
  })
})

describe("mcpServerActions", () => {
  const setup = (confirmed = true) => {
    const feed = fakeFeed(ready([server()]))
    const failures: (string | null)[] = []
    const asked: string[] = []
    let backs = 0
    const actions = mcpServerActions({
      t,
      servers: feed,
      origin: () => "https://dsh.example.com",
      confirm: async (request) => {
        asked.push(`${request.title} | ${request.description} | ${request.tone}`)
        return confirmed
      },
      back: () => {
        backs += 1
      },
      fail: (message) => failures.push(message),
    })
    return { feed, actions, failures, asked, backs: () => backs }
  }

  it("creates a draft and gives its page to the form", async () => {
    const h = setup()
    expect(
      await h.actions.create({ ...EMPTY_SERVER_DRAFT, id: "notes", name: "Notes", url: URL_TEXT }),
    ).toBe(mcpServerDetail("notes"))
    expect(h.feed.calls).toEqual(["create notes"])
  })

  it("shows a refusal and stays on the page", async () => {
    const h = setup()
    h.feed.create = async () => {
      throw new Error('an MCP server "notes" is already added')
    }
    expect(
      await h.actions.create({ ...EMPTY_SERVER_DRAFT, id: "notes", name: "Notes", url: URL_TEXT }),
    ).toBeNull()
    expect(h.failures.at(-1)).toBe('error.generic(an MCP server "notes" is already added)')
  })

  it("asks before it changes the transport, and says when the accounts go", async () => {
    const h = setup()
    await h.actions.changeConnection(server(), { auth: { kind: "none" } })
    expect(h.asked[0]).toContain("mcp.change.forget(Notes)")
    expect(h.asked[0]).toContain("danger")
    await h.actions.changeConnection(server(), {
      transport: { kind: "http", url: "https://other.example.com/mcp" },
    })
    expect(h.asked[1]).toContain("mcp.change.reopen(Notes)")
    expect(h.feed.calls).toEqual([
      'update notes {"auth":{"kind":"none"}}',
      'update notes {"transport":{"kind":"http","url":"https://other.example.com/mcp"}}',
    ])
  })

  it("does nothing when the change is refused at the question or empty", async () => {
    const h = setup(false)
    expect(await h.actions.changeConnection(server(), { auth: { kind: "none" } })).toBe(false)
    expect(await h.actions.changeConnection(server(), {})).toBe(true)
    expect(h.feed.calls).toEqual([])
  })

  it("asks before it deletes a server and goes back to the list", async () => {
    const h = setup()
    await h.actions.deleteServer(server())
    expect(h.asked[0]).toContain("mcp.delete.title(Notes)")
    expect(h.feed.calls).toEqual(["remove notes"])
    expect(h.backs()).toBe(1)
    const kept = setup(false)
    await kept.actions.deleteServer(server())
    expect(kept.feed.calls).toEqual([])
    expect(kept.backs()).toBe(0)
  })

  it("leaves a refused load to the server's problem and shows a lost connection", async () => {
    const h = setup()
    h.feed.loadTools = async () => {
      throw new McpServersError({ kind: "refused", message: "the MCP server wants an account" })
    }
    await h.actions.loadTools("notes", { kind: "host" })
    expect(h.failures).toEqual([null])
    h.feed.loadTools = async () => {
      throw new McpServersError({ kind: "connection", message: "lost" })
    }
    await h.actions.loadTools("notes", { kind: "host" })
    expect(h.failures.at(-1)).toBe("error.generic(lost)")
  })

  it("loads, pins and sets permissions by MCP name", async () => {
    const h = setup()
    await h.actions.loadTools("notes", { kind: "account", connectionId: "conn-1" })
    await h.actions.pin("notes", { echo: "allow", "write-note": "ask" })
    await h.actions.setDefaultPermission("notes", "write-note", "disallow")
    await h.actions.setSessions("notes", "bot")
    expect(await h.actions.rename("notes", "Notes 2")).toEqual({ ok: true })
    expect(h.feed.calls).toEqual([
      'load notes {"kind":"account","connectionId":"conn-1"}',
      'pin notes {"echo":"allow","write-note":"ask"}',
      "permission notes write-note disallow",
      'update notes {"sessions":"bot"}',
      'update notes {"name":"Notes 2"}',
    ])
  })
})

describe("createMcpServersFeed", () => {
  it("follows the Remote's watch and turns refusals into errors", async () => {
    const handles: { push(snapshot: McpServersSnapshot): void }[] = []
    const remote = {
      watch: () => {
        const queue: McpServersSnapshot[] = []
        let wake: (() => void) | undefined
        handles.push({
          push(next) {
            queue.push(next)
            wake?.()
          },
        })
        return {
          dispose: () => {},
          async *[Symbol.asyncIterator]() {
            while (true) {
              const next = queue.shift()
              if (next !== undefined) {
                yield next
                continue
              }
              await new Promise<void>((resolve) => {
                wake = resolve
              })
            }
          },
        }
      },
      create: async () => ({ ok: true, value: server() }),
      update: async () => ({ ok: false, error: { message: "the server name is empty" } }),
      deleteServer: async () => ({ ok: true, value: snapshotOf([]) }),
      loadTools: async () => ({ ok: true, value: server({ loaded: [echo] }) }),
      discover: async (id: string) => ({ ok: true, value: oauthServer({ id }) }),
      registerClient: async (_id: string, origin: string) =>
        origin === "https://dsh.example.com"
          ? { ok: true, value: oauthServer() }
          : { ok: false, error: { message: "not an origin" } },
      pin: async () => ({ ok: true, value: server({ state: "active" }) }),
      setDefaultPermission: async () => ({ ok: false, error: {} }),
    }
    const mount: Promise<RemoteMount> = Promise.resolve({
      status: "mounted",
      remote: { botMcpServers: remote } as unknown as BotCoreRemote,
    })
    const feed = createMcpServersFeed({ mount, generation: createStore<object | undefined>({}) })
    const off = feed.subscribe(() => {})
    await vi.waitFor(() => expect(handles).toHaveLength(1))
    handles[0]?.push(snapshotOf([server()]))
    await vi.waitFor(() =>
      expect(feed.getSnapshot()).toEqual({ status: "ready", snapshot: snapshotOf([server()]) }),
    )
    await expect(feed.loadTools("notes", { kind: "host" })).resolves.toMatchObject({
      loaded: [echo],
    })
    await expect(feed.update("notes", { name: "" })).rejects.toThrow("the server name is empty")
    await expect(feed.discover("docs")).resolves.toMatchObject({ id: "docs" })
    await expect(feed.registerClient("notes", "https://dsh.example.com")).resolves.toMatchObject({
      auth: { kind: "oauth" },
    })
    await expect(feed.registerClient("notes", "x")).rejects.toThrow("not an origin")
    await expect(feed.setDefaultPermission("notes", "echo", "ask")).rejects.toThrow(
      "a refusal without a message",
    )
    off()
  })

  it("fails when bot-core's Remote is not mounted", async () => {
    const feed = createMcpServersFeed({
      mount: Promise.resolve({ status: "failed", error: "no remote" }),
      generation: createStore<object | undefined>({}),
    })
    const off = feed.subscribe(() => {})
    await vi.waitFor(() =>
      expect(feed.getSnapshot()).toEqual({
        status: "failed",
        failure: { kind: "mount", message: "no remote" },
      }),
    )
    off()
  })
})

describe("followMcpServersSection", () => {
  it("shows the section only while MCP servers are available", () => {
    const sections = createGlobalSettingsSections()
    let state: McpServersState = { status: "loading" }
    const listeners = new Set<() => void>()
    const feed = {
      getSnapshot: () => state,
      subscribe(listener: () => void) {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
    }
    const set = (next: McpServersState) => {
      state = next
      for (const listener of [...listeners]) listener()
    }
    const section = {
      id: "bot-core.mcp-servers",
      order: 210,
      label: () => "MCP servers",
      icon: () => null,
      component: () => null,
    }
    const off = followMcpServersSection(feed, sections, section)
    expect(sections.getSnapshot()).toEqual([])
    set({ status: "ready", snapshot: snapshotOf([], true) })
    expect(sections.getSnapshot().map((item) => item.id)).toEqual(["bot-core.mcp-servers"])
    set({ status: "ready", snapshot: snapshotOf([], false) })
    expect(sections.getSnapshot()).toEqual([])
    set({ status: "ready", snapshot: snapshotOf([], true) })
    off()
    expect(sections.getSnapshot()).toEqual([])
  })
})

describe("the MCP servers wording", () => {
  it("has every English key in Japanese", () => {
    expect(Object.keys(MCP_SERVERS_JA).sort()).toEqual(Object.keys(MCP_SERVERS_EN).sort())
  })

  it("says what each session choice means", () => {
    expect(MCP_SERVERS_EN["mcp.sessions.main.meaning"]).toBe("Main session only")
    expect(MCP_SERVERS_EN["mcp.sessions.working.meaning"]).toBe("Sessions the bot works in")
    expect(MCP_SERVERS_EN["mcp.sessions.bot.meaning"]).toBe("All sessions, including subagents")
  })
})
