import { createServer } from "node:http"
import type { BotConnector, McpServerDefinition } from "@loutres/dsh-bot-core"
import { botSubject } from "@loutres/dsh-bot-core"
import { afterEach, describe, expect, it } from "vitest"
import { createFakeMcp, type FakeMcp } from "../../../../dev/fake-mcp/server.js"
import { connectionsSetup, OWNER } from "../../../dsh-bot-core/test/connections-support"
import { mcpConnector } from "../../src/connector-mcp/host/connector"
import { mcpProvider } from "../../src/connector-mcp/host/provider"
import type { McpSessions } from "../../src/connector-mcp/host/sessions"
import { noFetch, serverRecord } from "./support/setup"

const opened: (FakeMcp | { close(): Promise<void> })[] = []

afterEach(async () => {
  for (const server of opened.splice(0)) await server.close()
})

const TOKEN = "secret-token-value"

const definitionOf = (url: string): McpServerDefinition => ({
  id: "notes",
  name: "Notes",
  transport: { kind: "http", url },
  auth: { kind: "header", header: { kind: "bearer" } },
  sessions: "main",
  state: "draft",
  tools: [
    {
      mcpName: "echo",
      name: "echo",
      description: "Say it back",
      inputSchema: { type: "object" },
      permission: "allow",
    },
  ],
})

const throwawaySessions: McpSessions = {
  call: async () => {
    throw new Error("not used here")
  },
  close: async () => {},
}

function setupFor(definition: McpServerDefinition) {
  const provider = mcpProvider(serverRecord(definition), noFetch)
  return connectionsSetup({
    providers: [provider],
    connectors: [mcpConnector(definition, throwawaySessions, []) as BotConnector<unknown, unknown>],
    fetch: async () => {
      throw new Error("no OAuth here")
    },
  })
}

const attempt = (setup: ReturnType<typeof setupFor>, token: string, label = "work") =>
  setup.panel.connectCredential(OWNER, {
    provider: "mcp-notes",
    services: ["notes"],
    values: { token },
    label,
    subject: botSubject("b1"),
  })

describe("the provider of an MCP server with a header", () => {
  it("keeps the server fixed and asks for one token", () => {
    const provider = mcpProvider(serverRecord(definitionOf("https://mcp.example.com/mcp")), noFetch)
    expect(provider).toMatchObject({
      kind: "credential",
      id: "mcp-notes",
      services: ["notes"],
      name: "Notes",
      identity: "named",
      server: { kind: "fixed", url: "https://mcp.example.com/mcp" },
      http: { secret: "token", authorization: { kind: "bearer" }, rejected: [401] },
    })
    if (provider.kind !== "credential") throw new Error("not a credential provider")
    expect(provider.fields).toEqual([
      expect.objectContaining({ key: "token", kind: "secret", maxLength: 4096 }),
    ])
  })

  it("checks the token with an initialization and names the account by hand", async () => {
    const fake = createFakeMcp({ token: TOKEN, reply: "sse" })
    opened.push(fake)
    await fake.listen(0)
    const setup = setupFor(definitionOf(fake.url))
    const result = await attempt(setup, TOKEN)
    expect(result.connected).toBe(true)
    if (!result.connected) throw new Error("not connected")
    expect(result.view.account).toMatchObject({ displayName: "work" })
    expect(fake.calls("initialize")).toHaveLength(1)
    expect(fake.headersOf("initialize")[0]?.authorization).toBe(`Bearer ${TOKEN}`)
    expect(fake.calls("tools/list")).toHaveLength(0)
    expect(fake.deleted).toHaveLength(1)
  })

  it("says that the server did not accept the token", async () => {
    const fake = createFakeMcp({ token: TOKEN })
    opened.push(fake)
    await fake.listen(0)
    const setup = setupFor(definitionOf(fake.url))
    const result = await attempt(setup, "another-token")
    expect(result.connected).toBe(false)
    if (result.connected) throw new Error("connected")
    expect(result.reason).toEqual({
      en: "The MCP server did not accept the token. Check it with the owner of the server.",
      ja: "MCP サーバがトークンを受け付けませんでした。サーバの管理者に確かめてください。",
    })
  })

  it("says that the server refused the token", async () => {
    const fake = createFakeMcp({ token: TOKEN })
    fake.setForbidden(true)
    opened.push(fake)
    await fake.listen(0)
    const setup = setupFor(definitionOf(fake.url))
    const result = await attempt(setup, TOKEN)
    expect(result.connected).toBe(false)
    if (result.connected) throw new Error("connected")
    expect(result.reason.en).toMatch(/refused this token/)
    expect(result.reason.ja).toMatch(/断りました/)
  })

  it("says when the URL does not answer", async () => {
    const fake = createFakeMcp({ token: TOKEN })
    await fake.listen(0)
    const url = fake.url
    await fake.close()
    const setup = setupFor(definitionOf(url))
    const result = await attempt(setup, TOKEN)
    expect(result.connected).toBe(false)
    if (result.connected) throw new Error("connected")
    expect(result.reason.en).toMatch(/did not answer/)
    expect(result.reason.ja).toMatch(/応答がありません/)
  })

  it("says when the URL does not answer like an MCP server", async () => {
    const plain = createServer((_request, response) => {
      response.writeHead(200, { "content-type": "text/html" })
      response.end("<html>hello</html>")
    })
    await new Promise<void>((resolve) => plain.listen(0, "127.0.0.1", resolve))
    opened.push({ close: () => new Promise<void>((resolve) => plain.close(() => resolve())) })
    const address = plain.address()
    if (address === null || typeof address === "string") throw new Error("no address")
    const setup = setupFor(definitionOf(`http://127.0.0.1:${address.port}/mcp`))
    const result = await attempt(setup, TOKEN)
    expect(result.connected).toBe(false)
    if (result.connected) throw new Error("connected")
    expect(result.reason.en).toMatch(/did not answer like an MCP server/)
  })
})
