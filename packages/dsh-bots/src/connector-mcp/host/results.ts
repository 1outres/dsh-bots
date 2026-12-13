import type {
  BotConnectorImage,
  BotConnectorImageInput,
  BotConnectorResult,
  BotConnectorRun,
  ConnectorJson,
} from "@loutres/dsh-bot-core"
import type { McpCallResult, McpContent } from "@loutres/dsh-bot-core/mcp"

const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"] as const
type ImageType = (typeof IMAGE_TYPES)[number]

const MAX_IMAGE_BYTES = 16 << 20
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/

const isImageType = (value: string): value is ImageType =>
  (IMAGE_TYPES as readonly string[]).includes(value)

export function base64BytesLength(data: string): number {
  if (data.length % 4 !== 0 || !BASE64.test(data)) {
    throw new Error("the MCP server sent data that is not base64")
  }
  const padding = data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0
  return (data.length / 4) * 3 - padding
}

function bytesOf(data: string): Uint8Array {
  base64BytesLength(data)
  return new Uint8Array(Buffer.from(data, "base64"))
}

function imageOf(block: Extract<McpContent, { readonly type: "image" }>): BotConnectorImageInput {
  if (!isImageType(block.mimeType)) {
    throw new Error(`the MCP server sent an image of the type ${block.mimeType.slice(0, 60)}`)
  }
  const bytes = bytesOf(block.data)
  if (bytes.byteLength > MAX_IMAGE_BYTES) {
    throw new Error(`the MCP server sent an image larger than ${MAX_IMAGE_BYTES} bytes`)
  }
  return { mediaType: block.mimeType, data: bytes }
}

export function jsonValue(value: unknown, where: string): ConnectorJson {
  if (value === null || typeof value === "string" || typeof value === "boolean") return value
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error(`${where} holds a number that is not finite`)
    return value
  }
  if (Array.isArray(value)) return value.map((item, index) => jsonValue(item, `${where}[${index}]`))
  if (typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, jsonValue(item, `${where}.${key}`)]),
    )
  }
  throw new Error(`${where} is not JSON`)
}

type ImageAdmission = Pick<BotConnectorRun, "caller">

interface Collected {
  readonly texts: string[]
  readonly images: BotConnectorImage[]
}

async function collect(
  block: McpContent,
  admission: ImageAdmission,
  collected: Collected,
): Promise<void> {
  switch (block.type) {
    case "text":
      collected.texts.push(block.text)
      return
    case "image": {
      const image = imageOf(block)
      if (admission.caller === undefined) {
        collected.texts.push(
          `The image (${block.mimeType}) was not passed to the model: an approved action's result has no model to show it to`,
        )
        return
      }
      const admitted = await admission.caller.images.admit(image)
      if (!admitted.ok) {
        collected.texts.push(
          `The image (${block.mimeType}) was not passed to the model: ${admitted.reason}`,
        )
        return
      }
      collected.images.push(admitted.image)
      return
    }
    case "audio":
      collected.texts.push(
        `Audio (${block.mimeType}, ${base64BytesLength(block.data)} bytes) was not passed on`,
      )
      return
    case "resource_link":
      collected.texts.push(
        [
          `${block.name}: ${block.uri}`,
          ...(block.description === undefined ? [] : [block.description]),
        ].join("\n"),
      )
      return
    case "resource": {
      const { resource } = block
      if (resource.kind === "text") {
        collected.texts.push(resource.text)
        return
      }
      collected.texts.push(
        `${resource.mimeType ?? "The file"} (${base64BytesLength(resource.blob)} bytes) was not passed on`,
      )
    }
  }
}

export async function mcpResult(
  result: McpCallResult,
  admission: ImageAdmission,
): Promise<BotConnectorResult> {
  const collected: Collected = { texts: [], images: [] }
  for (const block of result.content) await collect(block, admission, collected)
  const text = collected.texts.join("\n\n")
  if (result.isError) {
    throw new Error(text === "" ? "The MCP server reported an error" : text)
  }
  return {
    ...(text === "" ? {} : { text }),
    ...(collected.images.length === 0 ? {} : { images: collected.images }),
    ...(result.structuredContent === undefined
      ? {}
      : { data: jsonValue(result.structuredContent, "the structured content") }),
  }
}
