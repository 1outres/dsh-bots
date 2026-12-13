import { McpHttpStatusError, McpProtocolError } from "@loutres/dsh-bot-core/mcp"
import { describe, expect, it } from "vitest"
import { registerOAuthClient } from "../../src/connector-mcp/host/discovery"
import { mcpFailureOf } from "../../src/connector-mcp/host/failures"
import type { McpFetch } from "../../src/connector-mcp/host/sender"
import { loadProblemText, verifyText } from "../../src/connector-mcp/host/texts"

const jsonFetch =
  (body: unknown): McpFetch =>
  async () => ({
    status: 201,
    headers: { forEach: () => {} },
    body: new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(JSON.stringify(body)))
        controller.close()
      },
    }),
  })

describe("the failure of an MCP server", () => {
  it("tells a status that is not about the URL apart from a URL that is not MCP", () => {
    expect(mcpFailureOf(new McpHttpStatusError(500))).toEqual({ kind: "status", status: 500 })
    expect(mcpFailureOf(new McpHttpStatusError(429))).toEqual({ kind: "status", status: 429 })
    expect(loadProblemText(mcpFailureOf(new McpHttpStatusError(500))).en).toMatch(/status 500/)
    expect(loadProblemText(mcpFailureOf(new McpHttpStatusError(500))).ja).toMatch(/500/)
    expect(mcpFailureOf(new McpHttpStatusError(404))).toEqual({ kind: "not-mcp" })
    expect(mcpFailureOf(new McpProtocolError("a body that is not JSON"))).toEqual({
      kind: "not-mcp",
    })
    expect(verifyText(mcpFailureOf(new McpHttpStatusError(503))).en).toMatch(/status 503/)
  })
})

describe("a client that an authorization server registers", () => {
  it("reads a public client as one with no secret when the answer names no method", async () => {
    const registered = await registerOAuthClient(
      {
        fetch: jsonFetch({ client_id: "client-1" }),
        signal: new AbortController().signal,
      },
      {
        endpoint: "https://auth.example.com/register",
        name: "Notes",
        redirectUri: "https://dsh.example.com/callback",
        scopes: [],
        authMethod: "none",
      },
    )
    expect(registered).toEqual({ clientId: "client-1", tokenEndpointAuthMethod: "none" })
  })

  it("keeps a client with a secret when the answer names no method", async () => {
    const registered = await registerOAuthClient(
      {
        fetch: jsonFetch({ client_id: "client-1", client_secret: "s3cret" }),
        signal: new AbortController().signal,
      },
      {
        endpoint: "https://auth.example.com/register",
        name: "Notes",
        redirectUri: "https://dsh.example.com/callback",
        scopes: [],
        authMethod: "none",
      },
    )
    expect(registered).toEqual({
      clientId: "client-1",
      clientSecret: "s3cret",
      tokenEndpointAuthMethod: "client_secret_basic",
    })
  })
})
