import { describe, expect, it } from "vitest"
import { createMcpClient, McpCallError, McpUnavailableError } from "../src/mcp/client"
import {
  McpProtocolError,
  parseCallResult,
  parseInitialize,
  parseToolList,
} from "../src/mcp/protocol"
import { openMcpSession } from "../src/mcp/session"
import { deadline, fakeTransport } from "./support/mcp"

describe("the MCP client", () => {
  it("matches replies by id, answers the server's ping and refuses its other requests", async () => {
    const fake = fakeTransport()
    const client = createMcpClient(fake.transport, { deadline })
    const first = client.request("tools/list", {}, { timeoutMs: 1000 })
    const second = client.request("tools/call", { name: "x" }, { timeoutMs: 1000 })
    fake.push({ jsonrpc: "2.0", id: 2, error: { code: -32602, message: "bad" } })
    fake.push({ jsonrpc: "2.0", method: "notifications/tools/list_changed" })
    fake.push({ jsonrpc: "2.0", id: "p", method: "ping" })
    fake.push({ jsonrpc: "2.0", id: 7, method: "roots/list" })
    fake.push({ jsonrpc: "2.0", id: 1, result: { tools: [] } })
    await expect(first).resolves.toEqual({ tools: [] })
    await expect(second).rejects.toThrow(McpCallError)
    await expect(second).rejects.toMatchObject({ code: -32602, message: "bad" })
    await new Promise((resolve) => setImmediate(resolve))
    expect(fake.sent.slice(2)).toEqual([
      { jsonrpc: "2.0", id: "p", result: {} },
      {
        jsonrpc: "2.0",
        id: 7,
        error: { code: -32601, message: "roots/list is not supported" },
      },
    ])
  })

  it("cancels an aborted request on the server and fails every call once the stream breaks", async () => {
    const fake = fakeTransport()
    const client = createMcpClient(fake.transport, { deadline })
    const stop = new AbortController()
    const call = client.request("tools/call", {}, { timeoutMs: 1000, signal: stop.signal })
    stop.abort(new Error("stopped"))
    await expect(call).rejects.toThrow("stopped")
    expect(fake.sent.at(-1)).toMatchObject({
      method: "notifications/cancelled",
      params: { requestId: 1 },
    })
    const open = client.request("tools/list", {}, { timeoutMs: 1000 })
    fake.end(new McpProtocolError("the server broke"))
    await expect(open).rejects.toThrow(/the server broke/)
    await expect(client.request("tools/list", {}, { timeoutMs: 1000 })).rejects.toThrow(
      /the server broke/,
    )
  })

  it("says the server is gone when its messages end", async () => {
    const fake = fakeTransport()
    const client = createMcpClient(fake.transport, { deadline })
    const open = client.request("tools/list", {}, { timeoutMs: 1000 })
    fake.end()
    await expect(open).rejects.toThrow(McpUnavailableError)
  })

  it("refuses what is not a JSON-RPC 2.0 message", async () => {
    const fake = fakeTransport()
    const client = createMcpClient(fake.transport, { deadline })
    const open = client.request("tools/list", {}, { timeoutMs: 1000 })
    fake.push({ jsonrpc: "1.0", id: 1, result: {} })
    await expect(open).rejects.toThrow(McpProtocolError)
  })

  it("gives up on a request that takes longer than its time", async () => {
    const fake = fakeTransport()
    const client = createMcpClient(fake.transport, { deadline })
    await expect(client.request("tools/list", {}, { timeoutMs: 5 })).rejects.toThrow(
      /tools\/list took longer than 5 ms/,
    )
  })
})

describe("an MCP session", () => {
  const answer = (message: { method?: string; id?: unknown }) => {
    switch (message.method) {
      case "initialize":
        return {
          result: {
            protocolVersion: "2025-06-18",
            capabilities: {},
            serverInfo: { name: "fake", version: "1" },
          },
        }
      case "tools/list":
        return {
          result: {
            tools: [{ name: "read", description: "Read", inputSchema: { type: "object" } }],
          },
        }
      case "tools/call":
        return { result: { content: [{ type: "text", text: "done" }] } }
      default:
        return { error: { code: -32601, message: "no" } }
    }
  }

  it("starts with initialize, then lists and calls tools", async () => {
    const fake = fakeTransport(answer)
    const signal = new AbortController().signal
    const session = await openMcpSession({
      transport: fake.transport,
      deadline,
      clientInfo: { name: "test", version: "1" },
      timeouts: { start: 1000, list: 1000 },
      signal,
    })
    expect(fake.sent).toEqual([
      {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name: "test", version: "1" },
        },
      },
      { jsonrpc: "2.0", method: "notifications/initialized" },
    ])
    expect(session.server).toEqual({ name: "fake", version: "1" })
    await expect(session.listTools(signal)).resolves.toEqual([
      { name: "read", description: "Read", inputSchema: { type: "object" } },
    ])
    await expect(
      session.callTool("read", { path: "/" }, { timeoutMs: 1000, signal }),
    ).resolves.toEqual({ content: [{ type: "text", text: "done" }], isError: false })
  })
})

describe("what the server answers", () => {
  it("is checked", () => {
    expect(() => parseToolList({ tools: [{ name: "a" }] })).toThrow(/no description/)
    expect(() => parseToolList({ tools: [], nextCursor: "2" })).toThrow(/pages/)
    expect(parseCallResult({ content: [{ type: "text", text: "a" }] })).toEqual({
      content: [{ type: "text", text: "a" }],
      isError: false,
    })
    expect(() => parseCallResult({ content: [{ type: "video" }] })).toThrow(/does not know/)
    expect(() => parseInitialize({ serverInfo: { name: "a" } })).toThrow(/server name and version/)
    expect(
      parseInitialize({ protocolVersion: "2025-06-18", serverInfo: { name: "a", version: "1" } }),
    ).toEqual({ name: "a", version: "1" })
  })
})

describe("a tool result with every kind of content", () => {
  it("keeps text, images, audio, links and embedded resources", () => {
    expect(
      parseCallResult({
        content: [
          { type: "text", text: "done" },
          { type: "audio", data: "AAAA", mimeType: "audio/wav" },
          {
            type: "resource_link",
            uri: "file:///a.txt",
            name: "a.txt",
            description: "A file",
            mimeType: "text/plain",
          },
          {
            type: "resource",
            resource: { uri: "file:///b.txt", mimeType: "text/plain", text: "hello" },
          },
          { type: "resource", resource: { uri: "file:///c.bin", blob: "AAAA" } },
        ],
        structuredContent: { total: 1 },
        isError: false,
      }),
    ).toEqual({
      content: [
        { type: "text", text: "done" },
        { type: "audio", data: "AAAA", mimeType: "audio/wav" },
        {
          type: "resource_link",
          uri: "file:///a.txt",
          name: "a.txt",
          description: "A file",
          mimeType: "text/plain",
        },
        {
          type: "resource",
          resource: { kind: "text", uri: "file:///b.txt", mimeType: "text/plain", text: "hello" },
        },
        { type: "resource", resource: { kind: "blob", uri: "file:///c.bin", blob: "AAAA" } },
      ],
      structuredContent: { total: 1 },
      isError: false,
    })
  })

  it("refuses content of an unknown kind and a resource with text and blob", () => {
    expect(() =>
      parseCallResult({ content: [{ type: "resource", resource: { uri: "a" } }] }),
    ).toThrow(/neither one text nor one blob/)
    expect(() =>
      parseCallResult({
        content: [{ type: "resource", resource: { uri: "a", text: "a", blob: "b" } }],
      }),
    ).toThrow(/neither one text nor one blob/)
    expect(() => parseCallResult({ content: [{ type: "link", uri: "a" }] })).toThrow(
      /does not know/,
    )
    expect(() => parseCallResult({ content: [], structuredContent: [] })).toThrow(/object/)
  })
})
