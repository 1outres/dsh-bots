import { describe, expect, it } from "vitest"
import {
  connectionChangeEffect,
  connectionChangeOf,
  connectionDraftOf,
  createOf,
  EMPTY_SERVER_DRAFT,
  type McpServerDraft,
  serverDraftBlock,
} from "../src/client/mcp-servers/draft"
import { MCP_ADD_DETAIL, mcpServerDetail, mcpServersPageOf } from "../src/client/mcp-servers/pages"
import {
  chooseTool,
  initialToolChoices,
  pinPermissionsOf,
  toolChoicesKey,
  toolRowsOf,
  toolsStageOf,
} from "../src/client/mcp-servers/tools"
import {
  authText,
  hasAccounts,
  mcpServersBadge,
  SESSIONS_MEANING,
  serverMeta,
  sessionsChoices,
  stateLook,
} from "../src/client/mcp-servers/view"
import type { McpServerView } from "../src/shared/mcp-servers"
import { t } from "./support/client"
import { broken, echo, server, URL_TEXT, writeNote } from "./support/mcp-servers"

const filled = (change: Partial<McpServerDraft> = {}): McpServerDraft => ({
  ...EMPTY_SERVER_DRAFT,
  id: "notes",
  name: "Notes",
  url: URL_TEXT,
  ...change,
})

describe("the draft of a new MCP server", () => {
  it("starts empty with HTTP, no auth and the Main session only", () => {
    expect(EMPTY_SERVER_DRAFT).toMatchObject({
      id: "",
      name: "",
      sessions: "main",
      transport: "http",
      url: "",
      auth: "none",
    })
  })

  it("says what is missing or wrong, in the order of the fields", () => {
    expect(serverDraftBlock(EMPTY_SERVER_DRAFT, [])).toEqual({ kind: "id-empty" })
    expect(serverDraftBlock(filled({ id: "Notes" }), [])).toEqual({ kind: "id-format" })
    expect(serverDraftBlock(filled({ id: "a".repeat(25) }), [])).toEqual({ kind: "id-format" })
    expect(serverDraftBlock(filled({ id: "gmail" }), [])).toEqual({ kind: "id-reserved" })
    expect(serverDraftBlock(filled(), ["notes"])).toEqual({ kind: "id-taken" })
    expect(serverDraftBlock(filled({ name: "  " }), [])).toEqual({ kind: "name-empty" })
    expect(serverDraftBlock(filled({ name: "n".repeat(65) }), [])).toEqual({ kind: "name-long" })
    expect(serverDraftBlock(filled({ url: "" }), [])).toEqual({ kind: "url-empty" })
    expect(serverDraftBlock(filled({ url: "mcp.example.com" }), [])).toEqual({
      kind: "url-invalid",
    })
    expect(serverDraftBlock(filled({ url: "ftp://mcp.example.com" }), [])).toEqual({
      kind: "url-invalid",
    })
    expect(serverDraftBlock(filled({ auth: "header", header: "header" }), [])).toEqual({
      kind: "header-name-empty",
    })
    expect(
      serverDraftBlock(filled({ auth: "header", header: "header", headerName: "X Key" }), []),
    ).toEqual({ kind: "header-name-invalid" })
    expect(serverDraftBlock(filled(), [])).toBeUndefined()
  })

  it("builds the server to create from the fields of its auth only", () => {
    expect(createOf(filled({ name: " Notes ", headerName: "X-Key" }))).toEqual({
      id: "notes",
      name: "Notes",
      transport: { kind: "http", url: URL_TEXT },
      auth: { kind: "none" },
      sessions: "main",
    })
    expect(
      createOf(filled({ auth: "header", header: "bearer", headerName: "X-Key" })).auth,
    ).toEqual({ kind: "header", header: { kind: "bearer" } })
    expect(
      createOf(filled({ auth: "header", header: "header", headerName: " X-Key " })).auth,
    ).toEqual({ kind: "header", header: { kind: "header", name: "X-Key" } })
    expect(createOf(filled({ url: ` ${URL_TEXT} ` })).transport).toEqual({
      kind: "http",
      url: URL_TEXT,
    })
  })
})

describe("changing the transport and auth of a server", () => {
  it("starts from the server's own transport and auth", () => {
    expect(connectionDraftOf(server())).toEqual({
      transport: "http",
      url: URL_TEXT,
      command: "",
      args: "",
      cwd: "",
      env: "",
      accountEnv: "",
      setup: "",
      auth: "header",
      header: "bearer",
      headerName: "",
      scopes: "",
    })
    expect(
      connectionDraftOf(
        server({ auth: { kind: "header", header: { kind: "header", name: "X-Key" } } }),
      ),
    ).toMatchObject({ auth: "header", header: "header", headerName: "X-Key" })
  })

  it("sends only what changed and says what the change does", () => {
    const current = server()
    const same = connectionDraftOf(current)
    expect(connectionChangeOf(current, same)).toEqual({})
    expect(connectionChangeEffect(current, {})).toBe("none")
    const moved = connectionChangeOf(current, { ...same, url: "https://other.example.com/mcp" })
    expect(moved).toEqual({ transport: { kind: "http", url: "https://other.example.com/mcp" } })
    expect(connectionChangeEffect(current, moved)).toBe("reopen")
    const opened = connectionChangeOf(current, { ...same, auth: "none" })
    expect(opened).toEqual({ auth: { kind: "none" } })
    expect(connectionChangeEffect(current, opened)).toBe("forget-accounts")
  })
})

describe("the pages of the MCP servers section", () => {
  it("names the add page and each server's page", () => {
    expect(mcpServersPageOf(null)).toEqual({ kind: "list" })
    expect(mcpServersPageOf(MCP_ADD_DETAIL)).toEqual({ kind: "add" })
    expect(mcpServersPageOf(mcpServerDetail("my_notes"))).toEqual({
      kind: "server",
      id: "my_notes",
    })
    expect(mcpServersPageOf("other")).toEqual({ kind: "list" })
    expect(mcpServersPageOf("server/")).toEqual({ kind: "list" })
  })
})

describe("the tools of a server", () => {
  it("loads, reviews, edits or accepts the tools depending on the server", () => {
    expect(toolsStageOf(server())).toEqual({ kind: "load" })
    expect(toolsStageOf(server({ loaded: [echo] }))).toEqual({ kind: "review", loaded: [echo] })
    expect(toolsStageOf(server({ state: "active", tools: [echo] }))).toEqual({
      kind: "active",
      tools: [echo],
    })
    expect(toolsStageOf(server({ state: "changed", tools: [echo] }))).toEqual({ kind: "load" })
    expect(
      toolsStageOf(
        server({
          state: "changed",
          tools: [echo],
          loaded: [echo, writeNote],
          differences: [{ kind: "added", mcpName: "write-note" }],
        }),
      ),
    ).toEqual({
      kind: "accept",
      loaded: [echo, writeNote],
      differences: [{ kind: "added", mcpName: "write-note" }],
    })
  })

  it("starts each usable tool at the permission the Host chose from its hints", () => {
    expect(initialToolChoices([echo, writeNote, broken])).toEqual({
      echo: "allow",
      "write-note": "ask",
    })
  })

  it("starts the choices again only when the loaded names or permissions change", () => {
    expect(toolChoicesKey([echo, writeNote])).toBe(toolChoicesKey([{ ...echo }, { ...writeNote }]))
    expect(toolChoicesKey([echo, writeNote])).not.toBe(
      toolChoicesKey([{ ...echo, permission: "ask" }, writeNote]),
    )
    expect(toolChoicesKey([echo])).not.toBe(toolChoicesKey([echo, broken]))
  })

  it("keeps a chosen permission per MCP name and pins every usable tool", () => {
    const choices = chooseTool(initialToolChoices([echo, writeNote, broken]), "echo", "disallow")
    expect(pinPermissionsOf([echo, writeNote, broken], choices)).toEqual({
      echo: "disallow",
      "write-note": "ask",
    })
    expect(() => pinPermissionsOf([echo, writeNote], { echo: "allow" })).toThrow(/write-note/)
  })

  it("shows the connector name, the original name only when it differs, and why a tool is unusable", () => {
    expect(toolRowsOf([echo, writeNote, broken], { echo: "ask", "write-note": "ask" })).toEqual([
      { kind: "usable", mcpName: "echo", label: "echo", permission: "ask" },
      {
        kind: "usable",
        mcpName: "write-note",
        label: "write_note",
        original: "write-note",
        permission: "ask",
      },
      { kind: "unusable", mcpName: "broken", label: "broken", reason: broken.unusable },
    ])
    expect(toolRowsOf([echo], {})).toEqual([
      { kind: "usable", mcpName: "echo", label: "echo", permission: "allow" },
    ])
  })
})

describe("how a server is shown", () => {
  it("shows its URL and state", () => {
    expect(serverMeta(server())).toBe(URL_TEXT)
    expect(stateLook("draft")).toEqual({ tone: "idle", label: "mcp.state.draft" })
    expect(stateLook("active")).toEqual({ tone: "success", label: "mcp.state.active" })
    expect(stateLook("changed")).toEqual({ tone: "warning", label: "mcp.state.changed" })
  })

  it("names its auth", () => {
    expect(authText(t, { kind: "none" })).toBe("mcp.auth.none")
    expect(authText(t, { kind: "header", header: { kind: "bearer" } })).toBe(
      "mcp.auth.header.bearer.value",
    )
    expect(authText(t, { kind: "header", header: { kind: "header", name: "X-Key" } })).toBe(
      "mcp.auth.header.named.value(X-Key)",
    )
  })

  it("offers the three session choices and the meaning of each", () => {
    expect(sessionsChoices(t).map((choice) => [choice.value, choice.label])).toEqual([
      ["main", "mcp.sessions.main"],
      ["working", "mcp.sessions.working"],
      ["bot", "mcp.sessions.bot"],
    ])
    expect(SESSIONS_MEANING).toEqual({
      main: "mcp.sessions.main.meaning",
      working: "mcp.sessions.working.meaning",
      bot: "mcp.sessions.bot.meaning",
    })
  })

  it("has accounts only when it has auth", () => {
    expect(hasAccounts(server())).toBe(true)
    expect(hasAccounts(server({ auth: { kind: "none" } }))).toBe(false)
  })

  it("puts a warning dot on the section while a server's tools changed", () => {
    const ready = (servers: McpServerView[]) =>
      ({ status: "ready", snapshot: { available: true, servers } }) as const
    expect(mcpServersBadge({ status: "loading" })).toBeNull()
    expect(mcpServersBadge(ready([server()]))).toBeNull()
    expect(mcpServersBadge(ready([server(), server({ id: "b", state: "changed" })]))?.tone).toBe(
      "warning",
    )
  })
})
