import { describe, expect, it, vi } from "vitest"
import type { McpServerRecord } from "../../src/connector-mcp/host/definition"
import {
  CHANGED_TOOLS_TEXT,
  forbiddenText,
  protocolVersionText,
  unauthorizedText,
} from "../../src/connector-mcp/host/texts"
import { ECHO, mcpSetup, NOTE, TOKEN, TOOLS } from "./support/setup"

const permissions = { echo: "allow" as const, "write-note": "ask" as const }

const ready = async (options: Parameters<typeof mcpSetup>[0] = {}) => {
  const setup = await mcpSetup(options)
  await setup.servers.create(setup.create)
  await setup.load()
  await setup.servers.pin("notes", permissions)
  return setup
}

describe("an MCP server", () => {
  it("starts as a draft with its account provider and no connector", async () => {
    const setup = await mcpSetup()
    const view = await setup.servers.create(setup.create)
    expect(view).toMatchObject({ id: "notes", name: "Notes", state: "draft", tools: [] })
    expect(setup.bot.provider("mcp-notes")).toMatchObject({
      kind: "credential",
      identity: "named",
      server: { kind: "fixed", url: setup.fake.url },
    })
    expect(setup.bot.connector("notes")).toBeUndefined()
    expect(setup.bot.registrations).toEqual(["provider mcp-notes"])
  })

  it("loads the tools of the account, names them and shows the unusable ones", async () => {
    const setup = await mcpSetup({ tools: TOOLS })
    await setup.servers.create(setup.create)
    const view = await setup.load()
    expect(view.loaded?.map((tool) => tool.name)).toEqual(["echo", "write_note", undefined])
    expect(view.loaded?.[0]).toMatchObject({ mcpName: "echo", permission: "allow" })
    expect(view.loaded?.[1]).toMatchObject({
      mcpName: "write-note",
      permission: "ask",
      description: 'Write a note (MCP tool "write-note")',
    })
    expect(view.loaded?.[2]).toMatchObject({
      mcpName: "broken",
      unusable: expect.stringMatching(/cannot be converted: broken\.properties\.a\.unknown/),
    })
    expect(view.loaded?.[2]?.permission).toBeUndefined()
    expect(view.tools).toEqual([])
    expect(setup.bot.connector("notes")).toBeUndefined()
    expect(setup.fake.headersOf("tools/list")[0]?.authorization).toBe(`Bearer ${TOKEN}`)
  })

  it("saves the pinned tools and registers the connector", async () => {
    const setup = await mcpSetup()
    await setup.servers.create(setup.create)
    await setup.load()
    const view = await setup.servers.pin("notes", permissions)
    expect(view.state).toBe("active")
    expect(view.loaded).toBeUndefined()
    expect(view.tools.map((tool) => tool.name)).toEqual(["echo", "write_note"])
    const connector = setup.bot.connector("notes")
    expect(connector?.tools.map((tool) => [tool.name, tool.permission])).toEqual([
      ["echo", "allow"],
      ["write_note", "ask"],
    ])
    expect(connector?.connections).toEqual({ kind: "credential", provider: "mcp-notes" })
  })

  it("changes the default permission of one tool", async () => {
    const setup = await ready()
    const view = await setup.servers.setDefaultPermission("notes", "write-note", "allow")
    expect(view.tools.find((tool) => tool.name === "write_note")?.permission).toBe("allow")
    expect(
      setup.bot.connector("notes")?.tools.find((tool) => tool.name === "write_note")?.permission,
    ).toBe("allow")
    await expect(setup.servers.setDefaultPermission("notes", "echo", "all")).rejects.toThrow(
      /permission must be one of/,
    )
    await expect(setup.servers.setDefaultPermission("notes", "nope", "allow")).rejects.toThrow(
      /not a tool of this server/,
    )
    await expect(
      setup.servers.setDefaultPermission("notes", "write_note", "allow"),
    ).rejects.toThrow(/not a tool of this server/)
  })

  it("keeps calling the tools of a server whose list holds a tool it cannot use", async () => {
    const setup = await ready({ tools: TOOLS })
    expect(setup.bot.connector("notes")?.tools.map((tool) => tool.name)).toEqual([
      "echo",
      "write_note",
    ])
    setup.fake.setResult("echo", (args) => ({
      content: [{ type: "text", text: `echo ${String(args.text)}` }],
    }))
    await expect(setup.call("echo", { text: "hi" })).resolves.toEqual({ text: "echo hi" })
    expect(setup.view().state).toBe("active")
  })

  it("keeps both changes when two default permissions change at the same time", async () => {
    const setup = await ready()
    await Promise.all([
      setup.servers.setDefaultPermission("notes", "echo", "disallow"),
      setup.servers.setDefaultPermission("notes", "write-note", "disallow"),
    ])
    const view = setup.view()
    expect(view.tools.find((tool) => tool.mcpName === "echo")?.permission).toBe("disallow")
    expect(view.tools.find((tool) => tool.mcpName === "write-note")?.permission).toBe("disallow")
    expect(setup.bot.connector("notes")?.tools.map((tool) => [tool.name, tool.permission])).toEqual(
      [
        ["echo", "disallow"],
        ["write_note", "disallow"],
      ],
    )
  })

  it("calls a tool, keeps its data, and never shows the token", async () => {
    const setup = await ready()
    setup.fake.setResult("echo", (args) => ({
      content: [{ type: "text", text: `echo ${String(args.text)}` }],
      structuredContent: { seen: String(args.text) },
    }))
    const answer = await setup.call("echo", { text: "hi" })
    expect(answer).toEqual({ text: "echo hi", data: { seen: "hi" } })
    expect(setup.fake.headersOf("tools/call")).toHaveLength(1)
    expect(setup.fake.calls("tools/call")[0]?.body.params).toEqual({
      name: "echo",
      arguments: { text: "hi" },
    })
    const everything = JSON.stringify({
      answer,
      log: setup.log,
      snapshot: setup.servers.snapshot(),
    })
    expect(everything).not.toContain(TOKEN)
  })

  it("adds a server with no auth, reads its tools on the host and calls without a header", async () => {
    const setup = await mcpSetup({ auth: "none" })
    await setup.servers.create(setup.create)
    await setup.load()
    await setup.servers.pin("notes", permissions)
    const answer = await setup.call("echo", { text: "hi" })
    expect(answer).toEqual({ text: "called echo" })
    expect(setup.fake.headersOf("tools/call")[0]?.authorization).toBeUndefined()
    expect(setup.connections).toBeUndefined()
  })

  it("marks the server changed when its tools changed and refuses calls until they are accepted", async () => {
    const setup = await ready({ reply: "sse" })
    setup.fake.setTools([
      { ...ECHO, description: "Say it back, twice" },
      { ...NOTE, annotations: { readOnlyHint: false } },
    ])
    setup.fake.listChanged()
    await setup.call("echo", { text: "a" }).catch(() => {})
    await setup.waitFor(() => setup.view().state === "changed", "the server to be changed")
    expect(setup.view().differences).toEqual([{ kind: "changed", mcpName: "echo" }])
    await expect(setup.call("echo", { text: "b" })).rejects.toThrow(CHANGED_TOOLS_TEXT)
    const loaded = await setup.load()
    expect(loaded.state).toBe("changed")
    expect(loaded.differences).toEqual([{ kind: "changed", mcpName: "echo" }])
    expect(loaded.loaded?.[0]).toMatchObject({ name: "echo", permission: "allow" })
    await setup.servers.pin("notes", permissions)
    expect(setup.view().state).toBe("active")
    await expect(setup.call("echo", { text: "c" })).resolves.toEqual({ text: "called echo" })
  })

  it("keeps the permission a tool had when a draft loads its tools again", async () => {
    const setup = await ready()
    const moved = await setup.servers.update("notes", {
      transport: { kind: "http", url: `${setup.fake.url}?again=1` },
    })
    expect(moved.state).toBe("draft")
    expect(moved.tools).toEqual([])
    const loaded = await setup.load()
    expect(loaded.loaded?.find((tool) => tool.mcpName === "echo")?.permission).toBe("allow")
    expect(loaded.loaded?.find((tool) => tool.mcpName === "write-note")?.permission).toBe("ask")
  })

  it("registers the provider again when the URL of a fixed server changes", async () => {
    const setup = await ready()
    const before = setup.bot.provider("mcp-notes")
    const url = `${setup.fake.url}?next=1`
    await setup.servers.update("notes", { transport: { kind: "http", url } })
    expect(setup.bot.provider("mcp-notes")).not.toBe(before)
    expect(setup.bot.provider("mcp-notes")).toMatchObject({
      server: { kind: "fixed", url },
    })
  })

  it("registers the connector again when the name or the sessions change", async () => {
    const setup = await ready()
    const before = setup.bot.connector("notes")
    const view = await setup.servers.update("notes", { name: "Notes 2", sessions: "bot" })
    expect(view.name).toBe("Notes 2")
    expect(view.sessions).toBe("bot")
    expect(setup.bot.connector("notes")).not.toBe(before)
    expect(setup.bot.connector("notes")).toMatchObject({ name: "Notes 2", sessions: "bot" })
    expect(
      setup.bot.registrations.filter((line) => line.startsWith("connector notes")),
    ).toHaveLength(2)
  })

  it("goes back to a draft and removes the accounts when the auth changes", async () => {
    const setup = await ready()
    expect(setup.connections?.connectionStore.list()).toHaveLength(1)
    const view = await setup.servers.update("notes", {
      auth: { kind: "header", header: { kind: "header", name: "X-Mcp-Key" } },
    })
    expect(view.state).toBe("draft")
    expect(view.tools).toEqual([])
    expect(view.loaded).toBeUndefined()
    expect(setup.connections?.connectionStore.list()).toEqual([])
    expect(setup.bot.provider("mcp-notes")).toMatchObject({
      http: { authorization: { kind: "header", name: "X-Mcp-Key" } },
    })
    expect(setup.bot.connector("notes")).toBeUndefined()
  })

  it("keeps the accounts when the new auth cannot be discovered", async () => {
    const setup = await ready()
    expect(setup.connections?.connectionStore.list()).toHaveLength(1)
    await expect(
      setup.servers.update("notes", { auth: { kind: "oauth", scopes: [] } }),
    ).rejects.toThrow()
    expect(setup.connections?.connectionStore.list()).toHaveLength(1)
    expect(setup.bot.provider("mcp-notes")).toMatchObject({
      kind: "credential",
      server: { kind: "fixed", url: setup.fake.url },
    })
    expect(setup.store.get("notes")?.definition.auth).toEqual({
      kind: "header",
      header: { kind: "bearer" },
    })
  })

  it("removes the server, its connector, its provider and its accounts", async () => {
    const setup = await ready()
    await setup.servers.deleteServer("notes")
    expect(setup.bot.forgotten).toEqual(["connector notes", "provider mcp-notes"])
    expect(setup.bot.connector("notes")).toBeUndefined()
    expect(setup.bot.provider("mcp-notes")).toBeUndefined()
    expect(setup.store.list()).toEqual([])
    expect(setup.servers.snapshot()).toEqual({ available: true, servers: [] })
    expect(setup.connections?.connectionStore.list()).toEqual([])
  })

  it("keeps the stored record when its connector cannot be registered", async () => {
    const setup = await mcpSetup({ refuseConnector: true })
    await setup.servers.create(setup.create)
    await setup.load()
    await expect(setup.servers.pin("notes", permissions)).rejects.toThrow(
      /connector "notes" is registered/,
    )
    expect(setup.store.get("notes")).toMatchObject({
      definition: { state: "draft", tools: [] },
    })
    expect(setup.view().problem).toMatchObject({
      topic: "connector",
      en: expect.stringMatching(
        /^This server is saved, but its connector could not be registered: /,
      ),
      ja: expect.stringMatching(
        /^このサーバは保存されていますが、コネクターを登録できませんでした: /,
      ),
    })
  })

  it("starts with a server it cannot register and keeps the other servers working", async () => {
    const bad = await mcpSetup({ refuseConnector: true })
    const good = await mcpSetup({ id: "docs", name: "Docs" })
    await good.servers.create(good.create)
    await good.load()
    await good.servers.pin("docs", permissions)
    const active = good.store.list()[0] as McpServerRecord
    await bad.store.put(active)
    await bad.store.put({
      ...active,
      definition: {
        ...active.definition,
        id: "notes",
        name: "Notes",
        transport: { kind: "http", url: bad.fake.url },
      },
    })
    await bad.servers.start()
    expect(bad.bot.connector("docs")).toBeDefined()
    expect(bad.view("docs").problem).toBeUndefined()
    expect(bad.bot.connector("notes")).toBeUndefined()
    expect(bad.view("notes").problem?.en).toMatch(
      /^This server is saved, but its connector could not be registered: /,
    )
  })

  it("stops telling the Web UI about the store after it is disposed", async () => {
    const setup = await ready()
    const seen = vi.fn()
    setup.servers.subscribe(seen)
    await setup.servers.dispose()
    await setup.store.put(setup.store.list()[0] as McpServerRecord)
    expect(seen).not.toHaveBeenCalled()
  })

  it("registers the active and changed servers again when the Host starts", async () => {
    const setup = await ready()
    const records = setup.store.list()
    const other = await mcpSetup()
    await other.store.put(records[0] as never)
    await other.servers.start()
    expect(other.bot.connector("notes")).toBeDefined()
    expect(other.bot.provider("mcp-notes")).toBeDefined()
  })
})

describe("the HTTP sessions of an MCP server", () => {
  it("initializes once and closes the session after ten minutes unused", async () => {
    const setup = await ready()
    const before = setup.fake.calls("initialize").length
    const deleted = setup.fake.deleted.length
    await setup.call("echo", { text: "a" })
    await setup.call("echo", { text: "b" })
    expect(setup.fake.calls("initialize")).toHaveLength(before + 1)
    await setup.clock.advance(10 * 60_000)
    await setup.waitFor(
      () => setup.fake.deleted.length === deleted + 1,
      "the session to be deleted",
    )
    await setup.call("echo", { text: "c" })
    expect(setup.fake.calls("initialize")).toHaveLength(before + 2)
  })

  it("initializes again and sends the same request once more when the session expired", async () => {
    const setup = await ready()
    const before = setup.fake.calls("initialize").length
    await setup.call("echo", { text: "a" })
    setup.fake.expire()
    await expect(setup.call("echo", { text: "b" })).resolves.toEqual({ text: "called echo" })
    expect(setup.fake.calls("initialize")).toHaveLength(before + 2)
    expect(setup.fake.calls("tools/call")).toHaveLength(3)
  })
})

describe("what an MCP server refuses", () => {
  it("refuses stdio with auth, a bad scope, a taken id and an unknown server", async () => {
    const setup = await mcpSetup()
    await expect(
      setup.servers.create({
        ...setup.create,
        transport: { kind: "stdio", command: "npx", args: [], env: {}, accountEnv: [] },
        auth: { kind: "header", header: { kind: "bearer" } },
      }),
    ).rejects.toThrow(/stdio MCP server has no auth/)
    await expect(
      setup.servers.create({ ...setup.create, auth: { kind: "oauth", scopes: [""] } }),
    ).rejects.toThrow(/must be one word/)
    await setup.servers.create(setup.create)
    await expect(setup.servers.create(setup.create)).rejects.toThrow(/already added/)
    await expect(setup.servers.update("other", { name: "Other" })).rejects.toThrow(
      /there is no MCP server/,
    )
    await expect(setup.servers.loadTools("notes", { kind: "host" })).rejects.toThrow(
      /choose an account/,
    )
  })

  it("refuses to save tools that were not loaded or whose permissions are missing", async () => {
    const setup = await mcpSetup()
    await setup.servers.create(setup.create)
    await expect(setup.servers.pin("notes", permissions)).rejects.toThrow(
      /load the tools before you save them/,
    )
    await setup.load()
    await expect(setup.servers.pin("notes", { echo: "allow" })).rejects.toThrow(/has no permission/)
    await expect(setup.servers.pin("notes", { ...permissions, unknown: "allow" })).rejects.toThrow(
      /not a tool this server can use/,
    )
    await expect(setup.servers.pin("notes", { ...permissions, echo: "sometimes" })).rejects.toThrow(
      /permissions must name each tool/,
    )
  })

  it("says in English and Japanese that the server did not answer", async () => {
    const setup = await mcpSetup()
    await setup.servers.create(setup.create)
    await setup.fake.close()
    await expect(setup.load()).rejects.toThrow()
    expect(setup.view().problem?.en).toMatch(/^This URL did not answer: /)
    expect(setup.view().problem?.ja).toMatch(/^この URL から応答がありませんでした: /)
  })

  it("says in English and Japanese that the server did not accept the token", async () => {
    const setup = await mcpSetup()
    await setup.servers.create(setup.create)
    setup.fake.setToken("another-token")
    await expect(setup.load()).rejects.toThrow()
    expect(setup.view().problem).toEqual({ topic: "tools", ...unauthorizedText() })
  })

  it("says in English and Japanese that the account must be entered again after the server refused it", async () => {
    const setup = await mcpSetup()
    await setup.servers.create(setup.create)
    setup.fake.setToken("another-token")
    await expect(setup.load()).rejects.toThrow()
    setup.fake.setToken(TOKEN)
    await expect(setup.load()).rejects.toThrow()
    expect(setup.view().problem?.en).toMatch(/^This account cannot be used now: /)
    expect(setup.view().problem?.ja).toMatch(/^このアカウントは今は使えません: /)
  })

  it("says in English and Japanese that the server refused the token", async () => {
    const setup = await mcpSetup()
    await setup.servers.create(setup.create)
    setup.fake.setForbidden(true)
    await expect(setup.load()).rejects.toThrow()
    expect(setup.view().problem).toEqual({ topic: "tools", ...forbiddenText() })
  })

  it("says in English and Japanese that the server speaks an unknown protocol version", async () => {
    const setup = await mcpSetup()
    await setup.servers.create(setup.create)
    setup.fake.setProtocolVersion("1999-01-01")
    await expect(setup.load()).rejects.toThrow()
    expect(setup.view().problem).toEqual({ topic: "tools", ...protocolVersionText("1999-01-01") })
  })

  it("forgets the problem once the tools load", async () => {
    const setup = await mcpSetup()
    await setup.servers.create(setup.create)
    setup.fake.setForbidden(true)
    await expect(setup.load()).rejects.toThrow()
    setup.fake.setForbidden(false)
    await setup.load()
    expect(setup.view().problem).toBeUndefined()
  })

  it("refuses an account source on a server with no auth", async () => {
    const setup = await mcpSetup({ auth: "none" })
    await setup.servers.create(setup.create)
    await expect(
      setup.servers.loadTools("notes", { kind: "account", connectionId: "conn-1" }),
    ).rejects.toThrow(/needs no account/)
  })
})
