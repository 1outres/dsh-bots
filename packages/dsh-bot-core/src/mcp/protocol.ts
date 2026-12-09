export const PROTOCOL_VERSION = "2025-06-18"

export const MCP_PROTOCOL_VERSIONS = ["2025-03-26", "2025-06-18", "2025-11-25"] as const

export function isMcpProtocolVersion(version: string): boolean {
  return (MCP_PROTOCOL_VERSIONS as readonly string[]).includes(version)
}

export interface McpServerInfo {
  readonly name: string
  readonly version: string
}

export interface McpTool {
  readonly name: string
  readonly description: string
  readonly inputSchema: { readonly type: "object"; readonly [keyword: string]: unknown }
  readonly annotations?: { readonly readOnlyHint?: boolean; readonly [hint: string]: unknown }
}

export type McpContent =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "image"; readonly data: string; readonly mimeType: string }
  | { readonly type: "audio"; readonly data: string; readonly mimeType: string }
  | {
      readonly type: "resource_link"
      readonly uri: string
      readonly name: string
      readonly description?: string
      readonly mimeType?: string
    }
  | { readonly type: "resource"; readonly resource: McpEmbeddedResource }

export type McpEmbeddedResource =
  | {
      readonly kind: "text"
      readonly uri: string
      readonly mimeType?: string
      readonly text: string
    }
  | {
      readonly kind: "blob"
      readonly uri: string
      readonly mimeType?: string
      readonly blob: string
    }

export interface McpCallResult {
  readonly content: readonly McpContent[]
  readonly isError: boolean
  readonly structuredContent?: unknown
}

export type McpOutgoingMessage =
  | {
      readonly jsonrpc: "2.0"
      readonly id: number
      readonly method: string
      readonly params?: object
    }
  | { readonly jsonrpc: "2.0"; readonly method: string; readonly params?: object }
  | { readonly jsonrpc: "2.0"; readonly id: number | string; readonly result: object }
  | {
      readonly jsonrpc: "2.0"
      readonly id: number | string
      readonly error: { readonly code: number; readonly message: string }
    }

export interface McpServerNotification {
  readonly kind: "notification"
  readonly method: string
}

export interface McpServerRequest {
  readonly kind: "request"
  readonly id: number | string
  readonly method: string
}

export interface McpServerReply {
  readonly kind: "reply"
  readonly id: number
  readonly result?: unknown
  readonly error?: { readonly code: number; readonly message: string }
}

export type McpServerMessage = McpServerNotification | McpServerRequest | McpServerReply

export class McpProtocolError extends Error {
  constructor(readonly detail: string) {
    super(`the MCP server answered something unexpected: ${detail}`)
    this.name = "McpProtocolError"
  }
}

const isJsonObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

export function parseServerMessage(value: unknown): McpServerMessage {
  if (!isJsonObject(value) || value.jsonrpc !== "2.0") {
    throw new McpProtocolError("a line that is not JSON-RPC 2.0")
  }
  if (typeof value.method === "string") {
    const id = value.id
    if (typeof id === "number" || typeof id === "string") {
      return { kind: "request", id, method: value.method }
    }
    return { kind: "notification", method: value.method }
  }
  if (typeof value.id !== "number") throw new McpProtocolError("a reply without a request id")
  const { error } = value
  if (error !== undefined) {
    const code = isJsonObject(error) && typeof error.code === "number" ? error.code : 0
    const message =
      isJsonObject(error) && typeof error.message === "string" ? error.message : "an error"
    return { kind: "reply", id: value.id, error: { code, message: message.slice(0, 4_000) } }
  }
  if ("result" in value) return { kind: "reply", id: value.id, result: value.result }
  throw new McpProtocolError("a reply without a result")
}

export function parseTool(value: unknown, where: string): McpTool {
  if (!isJsonObject(value)) throw new McpProtocolError(`${where} is not an object`)
  const { name, description, inputSchema, annotations } = value
  if (typeof name !== "string" || name === "") throw new McpProtocolError(`${where} has no name`)
  if (typeof description !== "string") throw new McpProtocolError(`${name} has no description`)
  if (!isJsonObject(inputSchema) || inputSchema.type !== "object") {
    throw new McpProtocolError(`${name} has no object input schema`)
  }
  if (annotations !== undefined && !isJsonObject(annotations)) {
    throw new McpProtocolError(`${name} has annotations that are not an object`)
  }
  return {
    name,
    description,
    inputSchema: inputSchema as McpTool["inputSchema"],
    ...(annotations === undefined ? {} : { annotations: annotations as McpTool["annotations"] }),
  }
}

export function parseToolList(value: unknown): readonly McpTool[] {
  if (!isJsonObject(value) || !Array.isArray(value.tools)) {
    throw new McpProtocolError("tools/list has no tools")
  }
  if (value.nextCursor !== undefined) {
    throw new McpProtocolError("tools/list answered in pages, which the connector does not read")
  }
  return value.tools.map((tool, index) => parseTool(tool, `tool ${index + 1}`))
}

function optionalText(
  value: Record<string, unknown>,
  key: string,
  where: string,
): string | undefined {
  const found = value[key]
  if (found === undefined) return undefined
  if (typeof found !== "string")
    throw new McpProtocolError(`${where} has a ${key} that is not text`)
  return found
}

function embeddedResource(value: unknown, where: string): McpEmbeddedResource {
  if (!isJsonObject(value)) throw new McpProtocolError(`${where} is not an object`)
  const uri = value.uri
  if (typeof uri !== "string") throw new McpProtocolError(`${where} has no uri`)
  const mimeType = optionalText(value, "mimeType", where)
  const text = value.text
  const blob = value.blob
  if (typeof text === "string" && blob === undefined) {
    return { kind: "text", uri, ...(mimeType === undefined ? {} : { mimeType }), text }
  }
  if (typeof blob === "string" && text === undefined) {
    return { kind: "blob", uri, ...(mimeType === undefined ? {} : { mimeType }), blob }
  }
  throw new McpProtocolError(`${where} has neither one text nor one blob`)
}

function contentBlock(block: unknown, index: number): McpContent {
  const where = `content ${index + 1}`
  if (!isJsonObject(block)) throw new McpProtocolError(`${where} is not an object`)
  switch (block.type) {
    case "text":
      if (typeof block.text !== "string") throw new McpProtocolError(`${where} has no text`)
      return { type: "text", text: block.text }
    case "image":
    case "audio":
      if (typeof block.data !== "string" || typeof block.mimeType !== "string") {
        throw new McpProtocolError(`${where} has no data and media type`)
      }
      return { type: block.type, data: block.data, mimeType: block.mimeType }
    case "resource_link": {
      const uri = block.uri
      const name = block.name
      if (typeof uri !== "string" || typeof name !== "string") {
        throw new McpProtocolError(`${where} has no uri and name`)
      }
      const description = optionalText(block, "description", where)
      const mimeType = optionalText(block, "mimeType", where)
      return {
        type: "resource_link",
        uri,
        name,
        ...(description === undefined ? {} : { description }),
        ...(mimeType === undefined ? {} : { mimeType }),
      }
    }
    case "resource":
      return { type: "resource", resource: embeddedResource(block.resource, `${where}.resource`) }
    default:
      throw new McpProtocolError(`${where} is of a kind this client does not know`)
  }
}

export function parseCallResult(value: unknown): McpCallResult {
  if (!isJsonObject(value) || !Array.isArray(value.content)) {
    throw new McpProtocolError("a tool's result has no content")
  }
  if (value.isError !== undefined && typeof value.isError !== "boolean") {
    throw new McpProtocolError("a tool's isError is not true or false")
  }
  if (value.structuredContent !== undefined && !isJsonObject(value.structuredContent)) {
    throw new McpProtocolError("a tool's structuredContent is not an object")
  }
  return {
    content: value.content.map((block, index) => contentBlock(block, index)),
    isError: value.isError === true,
    ...(value.structuredContent === undefined
      ? {}
      : { structuredContent: value.structuredContent }),
  }
}

export function parseInitialize(value: unknown): McpServerInfo {
  if (!isJsonObject(value) || !isJsonObject(value.serverInfo)) {
    throw new McpProtocolError("initialize has no serverInfo")
  }
  const { name, version } = value.serverInfo
  if (typeof name !== "string" || typeof version !== "string") {
    throw new McpProtocolError("initialize has no server name and version")
  }
  if (typeof value.protocolVersion !== "string") {
    throw new McpProtocolError("initialize has no protocol version")
  }
  return { name, version }
}
