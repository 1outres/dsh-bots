import { mcpProviderIdOf } from "@loutres/dsh-bot-core"
import { describe, expect, it } from "vitest"
import {
  applyChange,
  definitionOf,
  MCP_DOMAIN,
  type McpServerRecord,
  parseChange,
  parseCreate,
  parseServerId,
} from "../../src/connector-mcp/host/definition"

const http = { kind: "http" as const, url: "https://mcp.example.com/mcp" }

const create = (change: Record<string, unknown> = {}) => ({
  id: "notes",
  name: "Notes",
  transport: http,
  auth: { kind: "none" as const },
  sessions: "main" as const,
  ...change,
})

describe("an MCP server definition", () => {
  it("keeps a plain http server, a header and the sessions a person chose", () => {
    expect(
      parseCreate(
        create({ auth: { kind: "header", header: { kind: "header", name: "X-Team-Key" } } }),
      ),
    ).toEqual({
      id: "notes",
      name: "Notes",
      transport: http,
      auth: { kind: "header", header: { kind: "header", name: "X-Team-Key" } },
      sessions: "main",
    })
    expect(
      parseCreate(create({ transport: { kind: "http", url: "http://localhost:3400/mcp" } })),
    ).toMatchObject({
      transport: { kind: "http", url: "http://localhost:3400/mcp" },
    })
  })

  it("checks the id", () => {
    expect(parseServerId("notes_2")).toBe("notes_2")
    for (const id of ["Notes", "1notes", "no-tes", "", "a".repeat(25)]) {
      expect(() => parseServerId(id), id).toThrow(/server id/)
    }
    expect(() => parseServerId("redmine")).toThrow(/belongs to another connector/)
    expect(() => parseServerId("connector")).toThrow(/belongs to another connector/)
  })

  it("checks the name and the URL", () => {
    expect(() => parseCreate(create({ name: "  " }))).toThrow(/name is empty/)
    expect(() => parseCreate(create({ name: "a".repeat(65) }))).toThrow(/longer than 64/)
    expect(() => parseCreate(create({ name: "two\nlines" }))).toThrow(/one line/)
    expect(() => parseCreate(create({ transport: { kind: "http", url: "ftp://x" } }))).toThrow(
      /https:\/\//,
    )
    expect(() => parseCreate(create({ transport: { kind: "http", url: "not a url" } }))).toThrow(
      /not a URL/,
    )
    expect(() =>
      parseCreate(create({ transport: { kind: "http", url: "https://a:b@x.example/mcp" } })),
    ).toThrow(/name or a password/)
    expect(() =>
      parseCreate(create({ transport: { kind: "http", url: "https://x.example/mcp#a" } })),
    ).toThrow(/must not have a # part/)
  })

  it("refuses a header that another part sets", () => {
    for (const name of ["cookie", "HOST", "Content-Type", "not a header"]) {
      expect(() =>
        parseCreate(create({ auth: { kind: "header", header: { kind: "header", name } } })),
      ).toThrow(/header/)
    }
  })

  it("keeps a stdio server with no auth, and refuses auth or OAuth", () => {
    expect(
      parseCreate(
        create({
          transport: {
            kind: "stdio",
            command: "node",
            args: ["server.js"],
            env: { LOG: "1" },
            accountEnv: ["TOKEN"],
            setup: "true",
          },
        }),
      ),
    ).toMatchObject({
      transport: {
        kind: "stdio",
        command: "node",
        args: ["server.js"],
        env: { LOG: "1" },
        accountEnv: ["TOKEN"],
        setup: "true",
      },
    })
    expect(() =>
      parseCreate(
        create({
          transport: { kind: "stdio", command: "node", args: [], env: {}, accountEnv: [] },
          auth: { kind: "header", header: { kind: "bearer" } },
        }),
      ),
    ).toThrow(/stdio MCP server has no auth/)
    expect(
      parseCreate(create({ auth: { kind: "oauth", scopes: ["read", "write"] } })),
    ).toMatchObject({ auth: { kind: "oauth", scopes: ["read", "write"] } })
    expect(() => parseCreate(create({ auth: { kind: "oauth", scopes: ["two words"] } }))).toThrow(
      /must be one word/,
    )
    expect(() =>
      parseCreate(create({ auth: { kind: "oauth", scopes: ["read", "read"] } })),
    ).toThrow(/listed twice/)
  })

  it("checks the command, the arguments, the working directory, env and accountEnv", () => {
    const stdio = (change: Record<string, unknown>) =>
      create({
        transport: {
          kind: "stdio",
          command: "node",
          args: [],
          env: {},
          accountEnv: [],
          ...change,
        },
      })
    const cases: [Record<string, unknown>, RegExp][] = [
      [{ command: "" }, /command must be 1 to/],
      [{ command: "a".repeat(1025) }, /command must be 1 to/],
      [{ args: ["a".repeat(8193)] }, /argument is longer/],
      [{ args: Array.from({ length: 257 }, () => "a") }, /more than 256/],
      [{ cwd: "a".repeat(4097) }, /working directory must be 1 to 4096/],
      [{ env: { "1TOKEN": "x" } }, /environment name/],
      [{ env: { TOKEN: "x".repeat(8193) } }, /environment value/],
      [{ accountEnv: ["TOKEN", "TOKEN"] }, /twice/],
      [{ env: { TOKEN: "a" }, accountEnv: ["TOKEN"] }, /both env and accountEnv/],
      [{ accountEnv: ["1TOKEN"] }, /account environment name/],
      [{ setup: "a".repeat(64 * 1024 + 1) }, /setup is longer/],
    ]
    for (const [change, message] of cases) {
      expect(() => parseCreate(stdio(change)), JSON.stringify(change).slice(0, 80)).toThrow(message)
    }
  })

  it("names the provider after the id with _ as -", () => {
    expect(mcpProviderIdOf("my_notes")).toBe("mcp-my-notes")
    expect(mcpProviderIdOf("notes")).toBe("mcp-notes")
  })

  it("goes back to a draft when the transport or the auth changes, and keeps the tools it had", () => {
    const definition = {
      ...definitionOf(parseCreate(create())),
      state: "active" as const,
      tools: [
        {
          mcpName: "echo",
          name: "echo",
          description: "Say it back",
          inputSchema: { type: "object" as const },
          permission: "allow" as const,
        },
      ],
    }
    const record: McpServerRecord = { definition, carried: [], updatedAt: 1 }
    const moved = applyChange(
      record,
      parseChange({ transport: { kind: "http", url: "https://other.example/mcp" } }),
      2,
    )
    expect(moved.reopened).toBe(true)
    expect(moved.authChanged).toBe(false)
    expect(moved.record.definition.state).toBe("draft")
    expect(moved.record.definition.tools).toEqual([])
    expect(moved.record.carried).toEqual(definition.tools)
    expect(moved.record.updatedAt).toBe(2)
    const renamed = applyChange(record, parseChange({ name: "Other" }), 3)
    expect(renamed.reopened).toBe(false)
    expect(renamed.record.definition.state).toBe("active")
    expect(renamed.record.definition.name).toBe("Other")
    expect(renamed.record.definition.tools).toEqual(definition.tools)
    const authed = applyChange(
      record,
      parseChange({ auth: { kind: "header", header: { kind: "bearer" } } }),
      4,
    )
    expect(authed.authChanged).toBe(true)
    expect(authed.reopened).toBe(true)
  })

  it("does not see a change when only the order of the environment changes", () => {
    const record: McpServerRecord = {
      definition: {
        id: "notes",
        name: "Notes",
        transport: {
          kind: "stdio",
          command: "node",
          args: [],
          env: { A: "1", B: "2" },
          accountEnv: [],
        },
        auth: { kind: "none" },
        sessions: "main",
        tools: [],
        state: "active",
      },
      carried: [],
      updatedAt: 0,
    }
    const result = applyChange(
      record,
      parseChange({
        transport: {
          kind: "stdio",
          command: "node",
          args: [],
          env: { B: "2", A: "1" },
          accountEnv: [],
        },
      }),
      1,
    )
    expect(result.reopened).toBe(false)
    expect(result.record.definition.state).toBe("active")
  })

  it("stores one version of the servers table", () => {
    expect(MCP_DOMAIN).toMatchObject({
      name: "dsh_bot_mcp",
      version: 1,
      tables: { servers: { valueSchema: expect.anything() } },
    })
  })
})
