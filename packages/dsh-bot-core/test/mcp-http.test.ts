import { describe, expect, it } from "vitest"
import { McpUnavailableError } from "../src/mcp/client"
import {
  createHttpTransport,
  McpForbiddenError,
  type McpHttpRequest,
  type McpHttpResponse,
  McpHttpStatusError,
  McpProtocolVersionError,
  McpResponseError,
  McpSessionExpiredError,
  McpUnauthorizedError,
} from "../src/mcp/http"
import { McpProtocolError } from "../src/mcp/protocol"
import { openMcpSession } from "../src/mcp/session"
import { deadline } from "./support/mcp"

const encoder = new TextEncoder()
const decoder = new TextDecoder()

function json(value: unknown, headers: Record<string, string> = {}): McpHttpResponse {
  return {
    status: 200,
    headers: { "content-type": "application/json", ...headers },
    body: encoder.encode(JSON.stringify(value)),
  }
}

function sse(text: string, headers: Record<string, string> = {}): McpHttpResponse {
  return {
    status: 200,
    headers: { "content-type": "text/event-stream", ...headers },
    body: encoder.encode(text),
  }
}

function data(value: unknown): string {
  return `data: ${JSON.stringify(value)}\n\n`
}

const initialize = (headers: Record<string, string> = {}) =>
  json(
    {
      jsonrpc: "2.0",
      id: 1,
      result: {
        protocolVersion: "2025-06-18",
        capabilities: {},
        serverInfo: { name: "fake", version: "1" },
      },
    },
    headers,
  )

interface Sent {
  readonly request: McpHttpRequest
  readonly text: string
}

function fakeSender(answers: (request: McpHttpRequest, at: number) => McpHttpResponse) {
  const sent: Sent[] = []
  const sender = {
    async send(request: McpHttpRequest) {
      const at = sent.length
      sent.push({ request, text: decoder.decode(request.body ?? new Uint8Array(0)) })
      return answers(request, at)
    },
  }
  const messages = (at: number) => JSON.parse(sent[at].text)
  return { sender, sent, messages }
}

const messageOf = (request: McpHttpRequest): { method?: string } =>
  request.body === undefined ? {} : JSON.parse(decoder.decode(request.body))

const transportOf = (sender: { send(request: McpHttpRequest): Promise<McpHttpResponse> }) =>
  createHttpTransport({ sender, maxResponseBytes: 65_536, timeoutMs: 5_000 })

describe("the Streamable HTTP transport", () => {
  it("posts initialize without a session, then sends the session id and the version", async () => {
    const fake = fakeSender((_request, at) =>
      at === 0
        ? initialize({ "mcp-session-id": "s1" })
        : json({ jsonrpc: "2.0", id: 3, result: {} }),
    )
    const transport = transportOf(fake.sender)
    const initializeRequest = {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "test", version: "1" },
      },
    } as const
    await transport.send(initializeRequest)
    await transport.send({ jsonrpc: "2.0", method: "notifications/initialized" })
    await transport.send({ jsonrpc: "2.0", id: 3, method: "tools/list", params: {} })
    expect(fake.sent.map((sent) => sent.request.method)).toEqual(["POST", "POST", "POST"])
    expect(fake.sent[0].request.headers).toEqual({
      accept: "application/json, text/event-stream",
      "content-type": "application/json",
    })
    expect(fake.messages(0)).toEqual(initializeRequest)
    expect(fake.sent[1].request.headers).toEqual({
      accept: "application/json, text/event-stream",
      "content-type": "application/json",
      "mcp-session-id": "s1",
      "mcp-protocol-version": "2025-06-18",
    })
    expect(fake.sent[2].request.headers["mcp-session-id"]).toBe("s1")
    expect(fake.sent[1].request.timeoutMs).toBe(5_000)
    expect(fake.sent[1].request.signal).toBeInstanceOf(AbortSignal)
  })

  it("reads messages from a JSON body and from an SSE body with several events", async () => {
    const notification = { jsonrpc: "2.0", method: "notifications/message" }
    const reply = { jsonrpc: "2.0", id: 2, result: { tools: [] } }
    const fake = fakeSender((_request, at) => {
      if (at === 0) return initialize({ "mcp-session-id": "s1" })
      return sse(
        `: a comment\nevent: message\ndata: ${JSON.stringify(notification)}\n\ndata: ${JSON.stringify({ jsonrpc: "2.0", method: "notifications/progress" })}\n\ndata: {"jsonrpc":"2.0",\ndata: "id":2,"result":{"tools":[]}}\n\n`,
      )
    })
    const transport = transportOf(fake.sender)
    await transport.send(initializeRequest())
    const messages = transport.received[Symbol.asyncIterator]()
    await expect(messages.next()).resolves.toMatchObject({ done: false })
    await transport.send({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} })
    await expect(messages.next()).resolves.toEqual({ done: false, value: notification })
    await expect(messages.next()).resolves.toEqual({
      done: false,
      value: { jsonrpc: "2.0", method: "notifications/progress" },
    })
    await expect(messages.next()).resolves.toEqual({ done: false, value: reply })
  })

  it("takes a 202 with no body for a notification", async () => {
    const fake = fakeSender(() => ({ status: 202, headers: {}, body: new Uint8Array(0) }))
    const transport = transportOf(fake.sender)
    await expect(
      transport.send({ jsonrpc: "2.0", method: "notifications/initialized" }),
    ).resolves.toBeUndefined()
    expect(fake.sent).toHaveLength(1)
  })

  it("refuses an empty body for a request", async () => {
    const fake = fakeSender(() => ({ status: 200, headers: {}, body: new Uint8Array(0) }))
    const sent = transportOf(fake.sender).send({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/list",
      params: {},
    })
    await expect(sent).rejects.toThrow(McpResponseError)
    await expect(sent).rejects.toThrow(/empty body/)
  })

  it("starts again without the lost session and learns a new one", async () => {
    const fake = fakeSender((_request, at) => {
      if (at === 0) return initialize({ "mcp-session-id": "s1" })
      if (at === 1) return { status: 404, headers: {}, body: new Uint8Array(0) }
      return initialize({ "mcp-session-id": "s2" })
    })
    const transport = transportOf(fake.sender)
    await transport.send(initializeRequest())
    await expect(
      transport.send({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }),
    ).rejects.toThrow(McpSessionExpiredError)
    await transport.send(initializeRequest())
    expect(fake.sent[2].request.headers["mcp-session-id"]).toBeUndefined()
    await transport.send({ jsonrpc: "2.0", id: 3, method: "tools/list", params: {} })
    expect(fake.sent[3].request.headers["mcp-session-id"]).toBe("s2")
    await transport.close()
  })

  it("reports an expired session as its own error only once a session id was sent", async () => {
    const fake = fakeSender((_request, at) => {
      if (at === 0) return initialize({ "mcp-session-id": "s1" })
      return { status: 404, headers: {}, body: new Uint8Array(0) }
    })
    const transport = transportOf(fake.sender)
    await transport.send(initializeRequest())
    await expect(
      transport.send({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }),
    ).rejects.toThrow(McpSessionExpiredError)
    const fresh = fakeSender(() => ({ status: 404, headers: {}, body: new Uint8Array(0) }))
    await expect(
      transportOf(fresh.sender).send({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    ).rejects.toThrow(McpHttpStatusError)
  })

  it("carries WWW-Authenticate on 401 and 403, as its own errors", async () => {
    const unauthorized = transportOf(
      fakeSender(() => ({
        status: 401,
        headers: { "www-authenticate": 'Bearer error="invalid_token"' },
        body: new Uint8Array(0),
      })).sender,
    )
    const unauthorizedError = unauthorized.send({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {},
    })
    await expect(unauthorizedError).rejects.toThrow(McpUnauthorizedError)
    await expect(unauthorizedError).rejects.toMatchObject({
      wwwAuthenticate: 'Bearer error="invalid_token"',
    })
    const forbidden = transportOf(
      fakeSender(() => ({ status: 403, headers: {}, body: new Uint8Array(0) })).sender,
    )
    const forbiddenError = forbidden.send({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {},
    })
    await expect(forbiddenError).rejects.toThrow(McpForbiddenError)
    await expect(forbiddenError).rejects.toMatchObject({ wwwAuthenticate: undefined })
  })

  it("refuses another status, a body of another type, a body over the limit and a broken SSE", async () => {
    const ways: { answer: McpHttpResponse; error: unknown; text: RegExp }[] = [
      {
        answer: { status: 500, headers: {}, body: new Uint8Array(0) },
        error: McpHttpStatusError,
        text: /500/,
      },
      {
        answer: {
          status: 200,
          headers: { "content-type": "text/plain" },
          body: encoder.encode("hi"),
        },
        error: McpResponseError,
        text: /text\/plain/,
      },
      {
        answer: {
          status: 200,
          headers: { "content-type": "application/json" },
          body: encoder.encode("x".repeat(70_000)),
        },
        error: McpResponseError,
        text: /longer than 65536 bytes/,
      },
      {
        answer: sse("data: not json\n\n"),
        error: McpProtocolError,
        text: /not JSON/,
      },
      {
        answer: {
          status: 200,
          headers: { "content-type": "application/json" },
          body: encoder.encode("{oops"),
        },
        error: McpProtocolError,
        text: /not JSON/,
      },
    ]
    for (const way of ways) {
      const transport = transportOf(fakeSender(() => way.answer).sender)
      const sent = transport.send({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} })
      await expect(sent).rejects.toThrow(way.error as new (message: string) => Error)
      await expect(sent).rejects.toThrow(way.text)
    }
  })

  it("accepts the versions it knows and refuses another", async () => {
    const known = ["2025-03-26", "2025-11-25"]
    for (const version of known) {
      const fake = fakeSender((_request, at) =>
        at === 0
          ? json({
              jsonrpc: "2.0",
              id: 1,
              result: {
                protocolVersion: version,
                capabilities: {},
                serverInfo: { name: "fake", version: "1" },
              },
            })
          : json({ jsonrpc: "2.0", id: 2, result: {} }),
      )
      const transport = transportOf(fake.sender)
      await transport.send(initializeRequest())
      await transport.send({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} })
      expect(fake.sent[1].request.headers["mcp-protocol-version"]).toBe(version)
    }
    const unknown = transportOf(
      fakeSender(() =>
        json({
          jsonrpc: "2.0",
          id: 1,
          result: {
            protocolVersion: "2024-11-05",
            capabilities: {},
            serverInfo: { name: "fake", version: "1" },
          },
        }),
      ).sender,
    )
    const sent = unknown.send({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} })
    await expect(sent).rejects.toThrow(McpProtocolVersionError)
    await expect(sent).rejects.toThrow(/2024-11-05/)
  })

  it("sends DELETE with the session id on close and then refuses to send", async () => {
    const fake = fakeSender((request, at) => {
      if (request.method === "DELETE") return { status: 200, headers: {}, body: new Uint8Array(0) }
      return at === 0
        ? initialize({ "mcp-session-id": "s1" })
        : json({ jsonrpc: "2.0", id: 2, result: {} })
    })
    const transport = transportOf(fake.sender)
    const messages = transport.received[Symbol.asyncIterator]()
    await transport.send(initializeRequest())
    await messages.next()
    const closing = messages.next()
    await transport.close()
    expect(fake.sent.at(-1)?.request.method).toBe("DELETE")
    expect(fake.sent.at(-1)?.request.headers["mcp-session-id"]).toBe("s1")
    expect(fake.sent.at(-1)?.request.body).toBeUndefined()
    await expect(closing).rejects.toThrow(McpUnavailableError)
    await expect(closing).rejects.toThrow(/closed/)
    await expect(
      transport.send({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }),
    ).rejects.toThrow(/closed/)
  })

  it("sends no DELETE when the server gave no session", async () => {
    const fake = fakeSender(() => initialize())
    const transport = transportOf(fake.sender)
    await transport.send(initializeRequest())
    await transport.close()
    expect(fake.sent.map((sent) => sent.request.method)).toEqual(["POST"])
  })

  it("lets the client hear that the tool list changed over a session", async () => {
    const fake = fakeSender((request) => {
      if (messageOf(request).method === "initialize") return initialize({ "mcp-session-id": "s1" })
      if (messageOf(request).method === "tools/list")
        return sse(
          `${data({ jsonrpc: "2.0", method: "notifications/tools/list_changed" })}${data({ jsonrpc: "2.0", id: 2, result: { tools: [] } })}`,
        )
      return { status: 202, headers: {}, body: new Uint8Array(0) }
    })
    const session = await openMcpSession({
      transport: transportOf(fake.sender),
      deadline,
      clientInfo: { name: "test", version: "1" },
      timeouts: { start: 1_000, list: 1_000 },
      signal: new AbortController().signal,
    })
    let changes = 0
    const off = session.onToolsChanged(() => {
      changes += 1
    })
    await session.listTools(new AbortController().signal)
    expect(changes).toBe(1)
    off()
    await session.close()
  })

  it("answers a server request with -32601 in a POST", async () => {
    const fake = fakeSender((request) => {
      if (messageOf(request).method === "initialize") return initialize({ "mcp-session-id": "s1" })
      if (messageOf(request).method === "tools/list")
        return sse(
          `${data({ jsonrpc: "2.0", id: "r1", method: "roots/list" })}${data({ jsonrpc: "2.0", id: 2, result: { tools: [] } })}`,
        )
      return { status: 202, headers: {}, body: new Uint8Array(0) }
    })
    const session = await openMcpSession({
      transport: transportOf(fake.sender),
      deadline,
      clientInfo: { name: "test", version: "1" },
      timeouts: { start: 1_000, list: 1_000 },
      signal: new AbortController().signal,
    })
    await session.listTools(new AbortController().signal)
    await new Promise((resolve) => setImmediate(resolve))
    expect(fake.messages(fake.sent.length - 1)).toEqual({
      jsonrpc: "2.0",
      id: "r1",
      error: { code: -32601, message: "roots/list is not supported" },
    })
    await session.close()
  })
})

function initializeRequest() {
  return {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "test", version: "1" },
    },
  } as const
}
