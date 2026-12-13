import type {
  BotConnectorBotRun,
  BotConnectorImage,
  BotConnectorImageInput,
  BotConnectorResult,
} from "@loutres/dsh-bot-core"
import { type McpCallResult, McpProtocolError } from "@loutres/dsh-bot-core/mcp"

const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"] as const
type ImageType = (typeof IMAGE_TYPES)[number]
const MAX_IMAGE_BYTES = 16 << 20
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/

const isImageType = (value: string): value is ImageType =>
  (IMAGE_TYPES as readonly string[]).includes(value)

export function imageOf(block: {
  readonly data: string
  readonly mimeType: string
}): BotConnectorImageInput {
  if (!isImageType(block.mimeType)) {
    throw new Error(`Playwright MCP returned an image of type ${block.mimeType.slice(0, 60)}`)
  }
  if (block.data.length % 4 !== 0 || !BASE64.test(block.data)) {
    throw new Error("Playwright MCP returned an image that is not base64")
  }
  if ((block.data.length / 4) * 3 > MAX_IMAGE_BYTES) {
    throw new Error(`Playwright MCP returned an image larger than ${MAX_IMAGE_BYTES} bytes`)
  }
  return { mediaType: block.mimeType, data: new Uint8Array(Buffer.from(block.data, "base64")) }
}

export async function resultOf(
  result: McpCallResult,
  run: Pick<BotConnectorBotRun<unknown>, "caller">,
): Promise<BotConnectorResult> {
  const blocks = result.content.map((block, index) => {
    if (block.type !== "text" && block.type !== "image") {
      throw new McpProtocolError(`content ${index + 1} is neither text nor an image`)
    }
    return block
  })
  const texts: string[] = []
  const images: BotConnectorImage[] = []
  for (const block of blocks) {
    if (block.type === "text") {
      texts.push(block.text)
      continue
    }
    const image = imageOf(block)
    if (result.isError) continue
    if (run.caller === undefined) {
      texts.push("[An image was left out: an approved action's result carries text only.]")
      continue
    }
    const admitted = await run.caller.images.admit(image)
    if (!admitted.ok) throw new Error(`cannot show the image: ${admitted.reason}`)
    images.push(admitted.image)
  }
  const text = texts.join("\n\n")
  if (result.isError) throw new Error(text === "" ? "Playwright MCP reported an error" : text)
  return { ...(text === "" ? {} : { text }), ...(images.length === 0 ? {} : { images }) }
}
