import type {
  BotConnectorImage,
  BotConnectorRun,
  BotConnectorSchemaTool,
  McpServerDefinition,
} from "@loutres/dsh-bot-core"
import type { McpCallResult } from "@loutres/dsh-bot-core/mcp"
import { describe, expect, it, vi } from "vitest"
import { mcpConnector } from "../../src/connector-mcp/host/connector"
import type { McpSessions } from "../../src/connector-mcp/host/sessions"
import { CHANGED_TOOLS_TEXT } from "../../src/connector-mcp/host/texts"

const image: BotConnectorImage = { id: "i", width: 1, height: 1, source: { width: 1, height: 1 } }

const definition = (change: Partial<McpServerDefinition> = {}): McpServerDefinition => ({
  id: "notes",
  name: "Notes",
  transport: { kind: "http", url: "https://mcp.example.com/mcp" },
  auth: { kind: "none" },
  sessions: "main",
  state: "active",
  tools: [
    {
      mcpName: "write-note",
      name: "write_note",
      description: 'Write a note (MCP tool "write-note")',
      inputSchema: {
        type: "object",
        properties: { text: { type: "string" } },
        required: ["text"],
      },
      annotations: { readOnlyHint: false },
      permission: "ask",
    },
    {
      mcpName: "echo",
      name: "echo",
      description: "Say it back",
      inputSchema: { type: "object", properties: { text: { type: "string" } } },
      annotations: { readOnlyHint: true },
      permission: "allow",
    },
    {
      mcpName: "broken",
      description: "Cannot be used",
      inputSchema: { type: "object" },
      unusable: "its arguments cannot be converted",
    },
  ],
  ...change,
})

const sessionsOf = (
  result: McpCallResult = { content: [{ type: "text", text: "ok" }], isError: false },
) => {
  const call = vi.fn(async () => result)
  const sessions: McpSessions = { call, close: vi.fn(async () => {}) }
  return { sessions, call }
}

const toolOf = (connector: ReturnType<typeof mcpConnector>, name: string) => {
  const found = connector.tools.find((tool) => tool.name === name)
  if (found === undefined) throw new Error(`no tool ${name}`)
  return found as BotConnectorSchemaTool<BotConnectorRun<never>>
}

const run = (overrides: Record<string, unknown> = {}): BotConnectorRun =>
  ({
    subject: { kind: "bot", id: "b1", name: "Bot" },
    settings: {},
    files: { workspace: "/w", readFile: async () => new Uint8Array() },
    signal: new AbortController().signal,
    trigger: { kind: "call" },
    caller: {
      sessionId: "s1",
      images: { admit: async () => ({ ok: true as const, image }) },
    },
    ...overrides,
  }) as unknown as BotConnectorRun

describe("the MCP connector of a server", () => {
  it("takes its name, sessions and subjects from the definition", () => {
    const { sessions } = sessionsOf()
    const connector = mcpConnector(definition(), sessions, [])
    expect(connector).toMatchObject({
      id: "notes",
      name: "Notes",
      sessions: "main",
      subjects: ["bot", "workspace"],
      description: { en: "MCP server https://mcp.example.com/mcp" },
    })
    expect(connector.connections).toBeUndefined()
    expect(
      mcpConnector(
        definition({ auth: { kind: "header", header: { kind: "bearer" } } }),
        sessions,
        [],
      ).connections,
    ).toEqual({ kind: "credential", provider: "mcp-notes" })
  })

  it("registers the usable tools with their permission and the read-only hint", () => {
    const { sessions } = sessionsOf()
    const connector = mcpConnector(definition(), sessions, [])
    expect(connector.tools.map((tool) => tool.name)).toEqual(["write_note", "echo"])
    expect(toolOf(connector, "write_note")).toMatchObject({
      permission: "ask",
      readOnly: false,
      inputSchema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
    })
    expect(toolOf(connector, "echo")).toMatchObject({ permission: "allow", readOnly: true })
  })

  it("previews a call with the original tool name and the arguments, leaving the server name to the card", () => {
    const { sessions } = sessionsOf()
    const connector = mcpConnector(definition(), sessions, [])
    expect(toolOf(connector, "write_note").preview({ text: "hello", n: 2 }, undefined)).toEqual({
      title: "write-note",
      fields: [
        { label: "text", value: "hello" },
        { label: "n", value: "2" },
      ],
    })
    expect(
      toolOf(connector, "write_note").preview({ account: "work", text: "a" }, undefined).fields[0],
    ).toEqual({
      label: "Account",
      value: "work",
    })
  })

  it("calls the tool by its server name with the arguments and the subject's connection", async () => {
    const { sessions, call } = sessionsOf({
      content: [{ type: "text", text: "done" }],
      isError: false,
    })
    const connector = mcpConnector(definition(), sessions, [])
    const answer = await toolOf(connector, "write_note").execute(
      { text: "a" },
      run({
        connection: {
          info: {
            id: "conn-1",
            provider: "mcp-notes",
            method: "credential",
            services: ["notes"],
            label: "work",
            account: { subject: "conn-1", displayName: "work" },
            status: "active",
            createdAt: 1,
            authorizedAt: 1,
          },
          access: {},
        },
      }) as never,
    )
    expect(answer).toEqual({ text: "done" })
    expect(call).toHaveBeenCalledWith(
      expect.objectContaining({
        subject: { kind: "bot", id: "b1", name: "Bot" },
        connectionId: "conn-1",
      }),
      "write-note",
      { text: "a" },
    )
  })

  it("puts an image in the result", async () => {
    const { sessions } = sessionsOf({
      content: [
        { type: "text", text: "a picture" },
        { type: "image", mimeType: "image/png", data: Buffer.from("png").toString("base64") },
      ],
      isError: false,
    })
    const connector = mcpConnector(definition(), sessions, [])
    expect(await toolOf(connector, "echo").execute({}, run() as never)).toEqual({
      text: "a picture",
      images: [image],
    })
  })

  it("refuses every call while the tool list of the server changed", async () => {
    const { sessions, call } = sessionsOf()
    const connector = mcpConnector(definition({ state: "changed" }), sessions, [])
    await expect(toolOf(connector, "echo").execute({}, run() as never)).rejects.toThrow(
      CHANGED_TOOLS_TEXT,
    )
    expect(call).not.toHaveBeenCalled()
  })
})
