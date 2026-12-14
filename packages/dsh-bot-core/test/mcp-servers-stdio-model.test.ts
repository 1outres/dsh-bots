import { describe, expect, it } from "vitest"
import { MCP_SERVERS_EN, MCP_SERVERS_JA } from "../src/client/i18n-mcp-servers"
import {
  connectionChangeEffect,
  connectionChangeOf,
  connectionDraftOf,
  createOf,
  EMPTY_SERVER_DRAFT,
  MCP_TRANSPORT_KINDS,
  type McpServerDraft,
  serverDraftBlock,
  stdioProblemsOf,
} from "../src/client/mcp-servers/draft"
import { loadMissingOf, loadPlaceOf, loadPlanOf } from "../src/client/mcp-servers/load"
import { followLoadBots, readyBotsOf } from "../src/client/mcp-servers/load-bots"
import {
  blockText,
  hasAccounts,
  serverMeta,
  showsAuth,
  transportText,
} from "../src/client/mcp-servers/view"
import type { FeedState } from "../src/client/remote-feed"
import type { BotsState } from "../src/client/session-classification"
import type { ConnectionView, SecretConnectionView } from "../src/shared/connections"
import type { BotEnvironmentView } from "../src/shared/environment"
import { bot, t, value } from "./support/client"
import { server, stdioServer } from "./support/mcp-servers"

const stdio = (change: Partial<McpServerDraft> = {}): McpServerDraft => ({
  ...EMPTY_SERVER_DRAFT,
  id: "files",
  name: "Files",
  transport: "stdio",
  command: "npx",
  ...change,
})

const lines = (count: number, line: (index: number) => string) =>
  Array.from({ length: count }, (_, index) => line(index)).join("\n")

describe("the draft of a stdio MCP server", () => {
  it("offers HTTP and stdio and starts every stdio field empty", () => {
    expect(MCP_TRANSPORT_KINDS).toEqual(["http", "stdio"])
    expect(EMPTY_SERVER_DRAFT).toMatchObject({
      command: "",
      args: "",
      cwd: "",
      env: "",
      accountEnv: "",
      setup: "",
    })
  })

  it("builds one argument, env value and account name per line, and never an auth", () => {
    expect(
      createOf(
        stdio({
          command: " npx ",
          args: "-y\n@acme/files\n\n",
          cwd: " /srv/files ",
          env: "MODE=fast\n\n URL =https://a.example/?x=1\n",
          accountEnv: " FILES_TOKEN \n\nFILES_USER\n",
          setup: "npm install -g @acme/files\n",
          auth: "header",
          header: "header",
          headerName: "X-Key",
        }),
      ),
    ).toEqual({
      id: "files",
      name: "Files",
      transport: {
        kind: "stdio",
        command: "npx",
        args: ["-y", "@acme/files"],
        cwd: "/srv/files",
        env: { MODE: "fast", URL: "https://a.example/?x=1" },
        accountEnv: ["FILES_TOKEN", "FILES_USER"],
        setup: "npm install -g @acme/files\n",
      },
      auth: { kind: "none" },
      sessions: "main",
    })
  })

  it("leaves out an empty working directory and an empty setup", () => {
    expect(createOf(stdio({ cwd: "  ", setup: " \n " })).transport).toEqual({
      kind: "stdio",
      command: "npx",
      args: [],
      env: {},
      accountEnv: [],
    })
  })

  it("checks the stdio fields the way the Host does, in the order of the fields", () => {
    const block = (change: Partial<McpServerDraft>) => serverDraftBlock(stdio(change), [])
    expect(block({})).toBeUndefined()
    expect(block({ auth: "header", header: "header", headerName: "" })).toBeUndefined()
    expect(block({ command: " " })).toEqual({ kind: "command-empty" })
    expect(block({ command: "n".repeat(1025) })).toEqual({ kind: "command-long" })
    expect(block({ command: "npx\tfiles" })).toEqual({ kind: "command-line" })
    expect(block({ args: lines(257, (index) => `a${index}`) })).toEqual({ kind: "args-many" })
    expect(block({ args: `-y\n${"a".repeat(8193)}` })).toEqual({ kind: "arg-long" })
    expect(block({ args: lines(9, () => "a".repeat(8000)) })).toEqual({ kind: "args-long" })
    expect(block({ args: "a\u0000b" })).toEqual({ kind: "args-nul" })
    expect(block({ cwd: `/${"d".repeat(4096)}` })).toEqual({ kind: "cwd-long" })
    expect(block({ cwd: "/srv\u0007" })).toEqual({ kind: "cwd-line" })
    expect(block({ env: "MODE" })).toEqual({ kind: "env-format" })
    expect(block({ env: "=fast" })).toEqual({ kind: "env-format" })
    expect(block({ env: "1MODE=fast" })).toEqual({ kind: "env-name", name: "1MODE" })
    expect(block({ env: `${"N".repeat(65)}=1` })).toEqual({
      kind: "env-name",
      name: "N".repeat(65),
    })
    expect(block({ env: "MODE=a\nMODE=b" })).toEqual({ kind: "env-duplicate", name: "MODE" })
    expect(block({ env: lines(65, (index) => `V${index}=1`) })).toEqual({ kind: "env-many" })
    expect(block({ env: `MODE=${"v".repeat(8193)}` })).toEqual({
      kind: "env-value-long",
      name: "MODE",
    })
    expect(block({ env: "MODE=a\u0000" })).toEqual({ kind: "env-nul", name: "MODE" })
    expect(block({ accountEnv: "files-token" })).toEqual({
      kind: "account-env-name",
      name: "files-token",
    })
    expect(block({ accountEnv: "TOKEN\nTOKEN" })).toEqual({
      kind: "account-env-duplicate",
      name: "TOKEN",
    })
    expect(block({ accountEnv: lines(33, (index) => `T${index}`) })).toEqual({
      kind: "account-env-many",
    })
    expect(block({ env: "TOKEN=1", accountEnv: "TOKEN" })).toEqual({
      kind: "account-env-in-env",
      name: "TOKEN",
    })
    expect(block({ setup: "s".repeat(64 * 1024 + 1) })).toEqual({ kind: "setup-long" })
    expect(block({ setup: "echo\u0000" })).toEqual({ kind: "setup-nul" })
    expect(block({ command: "", env: "MODE" })).toEqual({ kind: "command-empty" })
  })

  it("puts each wrong value on its own row and leaves a missing command to the form's note", () => {
    expect(
      stdioProblemsOf(stdio({ command: "", args: "a\u0000", env: "MODE", setup: "x" })),
    ).toEqual({ args: { kind: "args-nul" }, env: { kind: "env-format" } })
    expect(
      stdioProblemsOf(
        stdio({ command: "a\tb", cwd: "/a\u0007", accountEnv: "a-b", setup: "\u0000" }),
      ),
    ).toEqual({
      command: { kind: "command-line" },
      cwd: { kind: "cwd-line" },
      accountEnv: { kind: "account-env-name", name: "a-b" },
      setup: { kind: "setup-nul" },
    })
    expect(stdioProblemsOf({ ...stdio({ env: "MODE" }), transport: "http" })).toEqual({})
  })

  it("names the variable in the text of its problem", () => {
    expect(blockText(t, { kind: "env-duplicate", name: "MODE" })).toBe(
      "mcp.block.env-duplicate(MODE)",
    )
    expect(blockText(t, { kind: "command-empty" })).toBe("mcp.block.command-empty")
  })
})

describe("changing a stdio server", () => {
  it("starts from the server's command, lines and fields", () => {
    expect(
      connectionDraftOf(
        stdioServer({
          transport: {
            kind: "stdio",
            command: "npx",
            args: ["-y", "@acme/files"],
            cwd: "/srv",
            env: { MODE: "fast", URL: "a=b" },
            accountEnv: ["FILES_TOKEN", "FILES_USER"],
            setup: "npm i\n",
          },
        }),
      ),
    ).toEqual({
      transport: "stdio",
      url: "",
      command: "npx",
      args: "-y\n@acme/files",
      cwd: "/srv",
      env: "MODE=fast\nURL=a=b",
      accountEnv: "FILES_TOKEN\nFILES_USER",
      setup: "npm i\n",
      auth: "none",
      header: "bearer",
      headerName: "",
      scopes: "",
    })
  })

  it("sends nothing when nothing changed and the new transport when a line changed", () => {
    const current = stdioServer()
    const same = connectionDraftOf(current)
    expect(connectionChangeOf(current, same)).toEqual({})
    const moved = connectionChangeOf(current, { ...same, args: "-y\n@acme/files@2" })
    expect(moved).toEqual({
      transport: {
        kind: "stdio",
        command: "npx",
        args: ["-y", "@acme/files@2"],
        env: { MODE: "fast" },
        accountEnv: ["FILES_TOKEN"],
      },
    })
    expect(connectionChangeEffect(current, moved)).toBe("reopen")
  })

  it("drops the accounts of a header server that becomes a stdio server", () => {
    const current = server()
    const change = connectionChangeOf(current, {
      ...connectionDraftOf(current),
      transport: "stdio",
      command: "npx",
    })
    expect(change.auth).toEqual({ kind: "none" })
    expect(change.transport).toMatchObject({ kind: "stdio", command: "npx" })
    expect(connectionChangeEffect(current, change)).toBe("forget-accounts")
  })
})

describe("how a stdio server is shown", () => {
  it("shows its command, no auth, and accounts only when it has account variables", () => {
    expect(serverMeta(stdioServer())).toBe("npx")
    expect(transportText(t, stdioServer().transport)).toBe("mcp.transport.stdio")
    expect(showsAuth(stdioServer())).toBe(false)
    expect(showsAuth(server())).toBe(true)
    expect(hasAccounts(stdioServer())).toBe(true)
    expect(
      hasAccounts(
        stdioServer({
          transport: { kind: "stdio", command: "npx", args: [], env: {}, accountEnv: [] },
        }),
      ),
    ).toBe(false)
    expect(hasAccounts(server())).toBe(true)
    expect(hasAccounts(server({ auth: { kind: "none" } }))).toBe(false)
  })
})

const account = (id: string, bots: string[], provider = "mcp-files"): SecretConnectionView => ({
  id,
  provider,
  method: "secret",
  services: ["files"],
  label: id,
  account: { subject: id, displayName: id },
  status: "active",
  createdAt: 0,
  authorizedAt: 0,
  bots,
})

const ada = { id: "ada", name: "Ada" }
const bo = { id: "bo", name: "Bo" }

describe("where a server's tools are loaded", () => {
  const accounts: readonly ConnectionView[] = [
    account("work", ["bo"]),
    account("home", ["ada", "bo"]),
  ]

  it("loads on the Host, with an account, or in a bot depending on the server", () => {
    expect(loadPlaceOf(server({ auth: { kind: "none" } }))).toBe("host")
    expect(loadPlaceOf(server())).toBe("account")
    expect(loadPlaceOf(stdioServer())).toBe("bot")
  })

  it("loads a server without auth on the Host", () => {
    const plan = loadPlanOf(server({ auth: { kind: "none" } }), { bots: [], accounts: [] }, {})
    expect(plan).toEqual({ place: "host", source: { kind: "host" } })
    expect(loadMissingOf(plan)).toBeUndefined()
  })

  it("loads a header server with the chosen account, or the first one", () => {
    const options = { bots: [], accounts }
    expect(loadPlanOf(server(), options, {})).toEqual({
      place: "account",
      accounts: [
        { id: "work", label: "work" },
        { id: "home", label: "home" },
      ],
      connectionId: "work",
      source: { kind: "account", connectionId: "work" },
    })
    expect(loadPlanOf(server(), options, { connectionId: "home" })).toMatchObject({
      connectionId: "home",
      source: { kind: "account", connectionId: "home" },
    })
    expect(loadPlanOf(server(), options, { connectionId: "gone" })).toMatchObject({
      connectionId: "work",
    })
    const none = loadPlanOf(server(), { bots: [], accounts: [] }, {})
    expect(none).toMatchObject({ connectionId: undefined, source: undefined })
    expect(loadMissingOf(none)).toBe("account")
  })

  it("loads a draft stdio server in a chosen bot with any account of the server", () => {
    const options = { bots: [ada, bo], accounts }
    expect(loadPlanOf(stdioServer(), options, {})).toEqual({
      place: "bot",
      bots: [ada, bo],
      botId: "ada",
      accounts: [
        { id: "work", label: "work" },
        { id: "home", label: "home" },
      ],
      connectionId: "work",
      source: { kind: "bot", botId: "ada", connectionId: "work" },
    })
    expect(loadPlanOf(stdioServer(), options, { botId: "bo", connectionId: "work" })).toMatchObject(
      {
        botId: "bo",
        accounts: [
          { id: "work", label: "work" },
          { id: "home", label: "home" },
        ],
        source: { kind: "bot", botId: "bo", connectionId: "work" },
      },
    )
    expect(
      loadPlanOf(stdioServer(), options, { botId: "ada", connectionId: "gone" }),
    ).toMatchObject({ connectionId: "work" })
  })

  it("loads a registered stdio server with an account assigned to the chosen bot", () => {
    const options = { bots: [ada, bo], accounts }
    const registered = stdioServer({ state: "active" })
    expect(loadPlanOf(registered, options, {})).toEqual({
      place: "bot",
      bots: [ada, bo],
      botId: "ada",
      accounts: [{ id: "home", label: "home" }],
      connectionId: "home",
      source: { kind: "bot", botId: "ada", connectionId: "home" },
    })
    expect(loadPlanOf(registered, options, { botId: "ada", connectionId: "work" })).toMatchObject({
      connectionId: "home",
    })
  })

  it("does not see a change when only the order of the environment changes", () => {
    const current = stdioServer({
      transport: {
        kind: "stdio",
        command: "npx",
        args: [],
        env: { A: "1", B: "2" },
        accountEnv: [],
      },
    })
    const draft = { ...connectionDraftOf(current), env: "B=2\nA=1" }
    expect(connectionChangeOf(current, draft)).toEqual({})
    expect(connectionChangeEffect(current, connectionChangeOf(current, draft))).toBe("none")
  })

  it("loads a stdio server without account variables in a bot alone", () => {
    const open = stdioServer({
      transport: { kind: "stdio", command: "npx", args: [], env: {}, accountEnv: [] },
    })
    expect(loadPlanOf(open, { bots: [bo], accounts }, {})).toEqual({
      place: "bot",
      bots: [bo],
      botId: "bo",
      accounts: undefined,
      connectionId: undefined,
      source: { kind: "bot", botId: "bo" },
    })
  })

  it("says what a stdio server still needs before it can load", () => {
    const noBot = loadPlanOf(stdioServer(), { bots: [], accounts }, {})
    expect(noBot).toMatchObject({ botId: undefined, source: undefined })
    expect(loadMissingOf(noBot)).toBe("bot")
    const noAccount = loadPlanOf(
      stdioServer({ state: "active" }),
      { bots: [ada], accounts: [account("work", ["bo"])] },
      {},
    )
    expect(noAccount).toMatchObject({ botId: "ada", accounts: [], source: undefined })
    expect(loadMissingOf(noAccount)).toBe("bot-account")
    const draftAccount = loadPlanOf(
      stdioServer(),
      { bots: [ada], accounts: [account("work", ["bo"])] },
      {},
    )
    expect(draftAccount).toMatchObject({
      botId: "ada",
      connectionId: "work",
      source: { kind: "bot", botId: "ada", connectionId: "work" },
    })
  })
})

const environmentOf = (botId: string, state: BotEnvironmentView["application"]) =>
  ({
    status: "ready",
    value: {
      botId,
      capacity: { status: "unavailable", reason: "unread" },
      needs: [],
      application: state,
      notices: [],
    },
  }) as const satisfies FeedState<BotEnvironmentView>

describe("the bots that can load a stdio server's tools", () => {
  const botsReady = (ids: string[]): BotsState => ({
    status: "ready",
    snapshot: {
      bots: ids.map((id) => bot(id, `${id}-main`)),
      pending: [],
      preparingSessionIds: [],
    },
  })

  it("lists only the bots whose VM runs with their settings", () => {
    const environments: Record<string, FeedState<BotEnvironmentView>> = {
      a: environmentOf("a", { state: "applied" }),
      b: environmentOf("b", { state: "applying" }),
      c: { status: "loading" },
      d: environmentOf("d", { state: "failed", reason: "no VM host" }),
    }
    expect(
      readyBotsOf(
        botsReady(["a", "b", "c", "d"]),
        (id) => environments[id] ?? { status: "loading" },
      ),
    ).toEqual([{ id: "a", name: "Bot a" }])
    expect(
      readyBotsOf({ status: "loading" }, () => environmentOf("a", { state: "applied" })),
    ).toEqual([])
  })

  it("follows the bots and each bot's VM, and stops following when nobody listens", () => {
    const bots = value<BotsState>(botsReady(["a"]))
    const feeds = new Map<string, ReturnType<typeof value<FeedState<BotEnvironmentView>>>>()
    const followed: string[] = []
    const environment = {
      bot(botId: string) {
        let feed = feeds.get(botId)
        if (feed === undefined) {
          feed = value<FeedState<BotEnvironmentView>>({ status: "loading" })
          feeds.set(botId, feed)
        }
        const source = feed
        return {
          getSnapshot: source.getSnapshot,
          subscribe(listener: () => void) {
            followed.push(`+${botId}`)
            const off = source.subscribe(listener)
            return () => {
              followed.push(`-${botId}`)
              off()
            }
          },
        }
      },
    }
    const ready = followLoadBots(bots, environment)
    let calls = 0
    const off = ready.subscribe(() => {
      calls += 1
    })
    expect(ready.getSnapshot()).toEqual([])
    feeds.get("a")?.set(environmentOf("a", { state: "applied" }))
    expect(ready.getSnapshot()).toEqual([{ id: "a", name: "Bot a" }])
    expect(ready.getSnapshot()).toBe(ready.getSnapshot())
    bots.set(botsReady(["a", "b"]))
    feeds.get("b")?.set(environmentOf("b", { state: "applied" }))
    expect(ready.getSnapshot().map((item) => item.id)).toEqual(["a", "b"])
    bots.set(botsReady(["b"]))
    expect(ready.getSnapshot().map((item) => item.id)).toEqual(["b"])
    expect(calls).toBe(3)
    off()
    expect(followed).toEqual(["+a", "+b", "-a", "-b"])
  })
})

describe("the checks the page shares with the Host", () => {
  const http = (change: Partial<McpServerDraft> = {}): McpServerDraft => ({
    ...EMPTY_SERVER_DRAFT,
    id: "notes",
    name: "Notes",
    url: "https://notes.example/mcp",
    ...change,
  })

  it("refuses what the Host refuses, on the row of the value", () => {
    expect(serverDraftBlock(http({ url: "https://a:b@notes.example/mcp" }), [])).toEqual({
      kind: "url-credentials",
    })
    expect(serverDraftBlock(http({ url: "https://notes.example/mcp#a" }), [])).toEqual({
      kind: "url-fragment",
    })
    expect(
      serverDraftBlock(http({ url: `https://notes.example/${"a".repeat(2048)}` }), []),
    ).toEqual({ kind: "url-long" })
    expect(serverDraftBlock(http({ name: "a\tb" }), [])).toEqual({ kind: "name-line" })
    expect(
      serverDraftBlock(http({ auth: "header", header: "header", headerName: "Cookie" }), []),
    ).toEqual({ kind: "header-name-reserved" })
  })

  it("has a text in both languages for every problem it can name", () => {
    const kinds = [
      "name-line",
      "url-long",
      "url-credentials",
      "url-fragment",
      "header-name-reserved",
      "cwd-empty",
    ]
    for (const kind of kinds) {
      expect(MCP_SERVERS_EN[`mcp.block.${kind}` as keyof typeof MCP_SERVERS_EN]).toBeTypeOf(
        "string",
      )
      expect(MCP_SERVERS_JA[`mcp.block.${kind}` as keyof typeof MCP_SERVERS_JA]).toBeTypeOf(
        "string",
      )
    }
  })
})
