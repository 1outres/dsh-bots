import { McpUnavailableError } from "./client"
import { eventStreamData } from "./event-stream"
import { createMessageQueue } from "./messages"
import { isMcpProtocolVersion, type McpOutgoingMessage, McpProtocolError } from "./protocol"
import type { McpTransport } from "./transport"

const encoder = new TextEncoder()
const decoder = new TextDecoder()
const JSON_TYPE = "application/json"
const SSE_TYPE = "text/event-stream"

export interface McpHttpRequest {
  readonly method: "POST" | "DELETE"
  readonly headers: Readonly<Record<string, string>>
  readonly body: Uint8Array | undefined
  readonly timeoutMs: number
  readonly signal: AbortSignal
}

export interface McpHttpResponse {
  readonly status: number
  readonly headers: Readonly<Record<string, string>>
  readonly body: Uint8Array
}

export interface McpHttpSender {
  send(request: McpHttpRequest): Promise<McpHttpResponse>
}

export interface HttpTransportOptions {
  readonly sender: McpHttpSender
  readonly maxResponseBytes: number
  readonly timeoutMs: number
}

export class McpHttpStatusError extends Error {
  constructor(readonly status: number) {
    super(`the MCP server answered with the status ${status}`)
    this.name = "McpHttpStatusError"
  }
}

export class McpSessionExpiredError extends Error {
  constructor() {
    super("the MCP session expired; initialize it again and send the request once more")
    this.name = "McpSessionExpiredError"
  }
}

export class McpUnauthorizedError extends Error {
  constructor(readonly wwwAuthenticate: string | undefined) {
    super(
      wwwAuthenticate === undefined
        ? "the MCP server wants an account: it answered 401"
        : `the MCP server wants an account: it answered 401 with "${wwwAuthenticate}"`,
    )
    this.name = "McpUnauthorizedError"
  }
}

export class McpForbiddenError extends Error {
  constructor(readonly wwwAuthenticate: string | undefined) {
    super(
      wwwAuthenticate === undefined
        ? "the MCP server refused this account: it answered 403"
        : `the MCP server refused this account: it answered 403 with "${wwwAuthenticate}"`,
    )
    this.name = "McpForbiddenError"
  }
}

export class McpResponseError extends Error {
  constructor(message: string) {
    super(`the MCP server answered something this client cannot read: ${message}`)
    this.name = "McpResponseError"
  }
}

export class McpProtocolVersionError extends Error {
  constructor(readonly version: string) {
    super(
      `the MCP server answered the protocol version "${version}", which this client does not know`,
    )
    this.name = "McpProtocolVersionError"
  }
}

const headerValue = (
  headers: Readonly<Record<string, string>>,
  name: string,
): string | undefined => {
  const wanted = name.toLowerCase()
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === wanted) return value
  }
  return undefined
}

const mediaTypeOf = (headers: Readonly<Record<string, string>>): string | undefined => {
  const value = headerValue(headers, "content-type")
  if (value === undefined) return undefined
  return value.split(";")[0].trim().toLowerCase()
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const isReplyTo = (value: unknown, id: number): boolean =>
  isRecord(value) && value.jsonrpc === "2.0" && value.id === id && "result" in value

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text)
  } catch {
    throw new McpProtocolError("a body that is not JSON")
  }
}

const requestIdOf = (message: McpOutgoingMessage): number | undefined =>
  "method" in message && "id" in message ? message.id : undefined

const initializeIdOf = (message: McpOutgoingMessage): number | undefined =>
  "method" in message && message.method === "initialize" && "id" in message ? message.id : undefined

export function createHttpTransport(options: HttpTransportOptions): McpTransport {
  const queue = createMessageQueue<unknown>()
  const closing = new AbortController()
  let sessionId: string | undefined
  let protocolVersion: string | undefined
  let closed = false

  const headersFor = (session: string | undefined): Record<string, string> => ({
    accept: "application/json, text/event-stream",
    "content-type": "application/json",
    ...(session === undefined ? {} : { "mcp-session-id": session }),
    ...(protocolVersion === undefined ? {} : { "mcp-protocol-version": protocolVersion }),
  })

  const requireStatus = (response: McpHttpResponse) => {
    const { status, headers } = response
    if (status === 401) throw new McpUnauthorizedError(headerValue(headers, "www-authenticate"))
    if (status === 403) throw new McpForbiddenError(headerValue(headers, "www-authenticate"))
    if (status < 200 || status >= 300) throw new McpHttpStatusError(status)
  }

  const negotiate = (value: Record<string, unknown>) => {
    const result = value.result
    if (!isRecord(result)) throw new McpProtocolError("an initialize reply without a result")
    const version = result.protocolVersion
    if (typeof version !== "string") {
      throw new McpProtocolError("an initialize reply without a protocol version")
    }
    if (!isMcpProtocolVersion(version)) throw new McpProtocolVersionError(version)
    protocolVersion = version
  }

  const deliver = (value: unknown, initializeId: number | undefined) => {
    if (initializeId !== undefined && isReplyTo(value, initializeId)) {
      negotiate(value as Record<string, unknown>)
    }
    queue.push(value)
  }

  const read = (
    response: McpHttpResponse,
    initializeId: number | undefined,
    isRequest: boolean,
  ) => {
    if (response.body.byteLength > options.maxResponseBytes) {
      throw new McpResponseError(`a body longer than ${options.maxResponseBytes} bytes`)
    }
    if (response.body.byteLength === 0) {
      if (isRequest) throw new McpResponseError("an empty body for a request")
      return
    }
    const type = mediaTypeOf(response.headers)
    if (type === JSON_TYPE) {
      deliver(parseJson(decoder.decode(response.body)), initializeId)
      return
    }
    if (type === SSE_TYPE) {
      for (const payload of eventStreamData(response.body))
        deliver(parseJson(payload), initializeId)
      return
    }
    throw new McpResponseError(
      `a body of the type "${type ?? "none"}", not ${JSON_TYPE} or ${SSE_TYPE}`,
    )
  }

  const removeClosing = (stop: () => void) => closing.signal.removeEventListener("abort", stop)

  return {
    received: queue.received,
    async send(message) {
      if (closed) throw new McpUnavailableError("the connection was closed")
      const session = sessionId
      const initializeId = initializeIdOf(message)
      const controller = new AbortController()
      const stop = () => controller.abort()
      closing.signal.addEventListener("abort", stop, { once: true })
      try {
        const response = await options.sender.send({
          method: "POST",
          headers: headersFor(session),
          body: encoder.encode(JSON.stringify(message)),
          timeoutMs: options.timeoutMs,
          signal: controller.signal,
        })
        if (
          initializeId !== undefined &&
          response.status >= 200 &&
          response.status < 300 &&
          session === undefined
        ) {
          sessionId = headerValue(response.headers, "mcp-session-id")
        }
        const isRequest = requestIdOf(message) !== undefined
        if (response.status === 404 && session !== undefined && isRequest) {
          sessionId = undefined
          protocolVersion = undefined
          throw new McpSessionExpiredError()
        }
        requireStatus(response)
        read(response, initializeId, isRequest)
      } finally {
        removeClosing(stop)
      }
    },
    async close() {
      if (closed) return
      closed = true
      closing.abort()
      queue.close(new McpUnavailableError("the connection was closed"))
      const session = sessionId
      sessionId = undefined
      if (session === undefined) return
      const response = await options.sender.send({
        method: "DELETE",
        headers: {
          "mcp-session-id": session,
          ...(protocolVersion === undefined ? {} : { "mcp-protocol-version": protocolVersion }),
        },
        body: undefined,
        timeoutMs: options.timeoutMs,
        signal: new AbortController().signal,
      })
      if (response.status === 404 || response.status === 405) return
      if (response.status < 200 || response.status >= 300) {
        throw new McpHttpStatusError(response.status)
      }
    },
  }
}
