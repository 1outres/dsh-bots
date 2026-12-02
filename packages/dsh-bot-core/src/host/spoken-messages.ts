import { botPrincipalOf } from "./operator/principal"
import { counted } from "./plural"

export interface TranscriptBlock {
  readonly type: string
  readonly text?: string
  readonly name?: string
  readonly id?: string
  readonly arguments?: string
  readonly attachment?: unknown
}

export interface TranscriptMessage {
  readonly id: string
  readonly role: string
  readonly content: readonly TranscriptBlock[]
  readonly toolCallId?: string
  readonly isError?: boolean
  readonly source: {
    readonly kind: string
    readonly form?: string
    readonly summary?: string
    readonly principal?: unknown
  }
}

export type Speaker = "person" | "main" | "bot"

export interface SpokenMessage {
  readonly id: string
  readonly speaker: Speaker
  readonly text: string
  readonly images: number
  readonly tools: readonly string[]
}

export const textsOf = (message: TranscriptMessage): readonly string[] =>
  message.content.flatMap((block) =>
    block.type === "text" && typeof block.text === "string" && block.text.trim() !== ""
      ? [block.text.trim()]
      : [],
  )

export function spokenMessageOf(message: TranscriptMessage): SpokenMessage | undefined {
  if (message.role === "assistant") {
    const text = textsOf(message).join("\n")
    const tools = message.content.flatMap((block) =>
      block.type === "tool-call" && typeof block.name === "string" ? [block.name] : [],
    )
    return text === "" && tools.length === 0
      ? undefined
      : { id: message.id, speaker: "bot", text, images: 0, tools }
  }
  if (message.role !== "user" || message.source.kind !== "user") return undefined
  return {
    id: message.id,
    speaker: botPrincipalOf(message.source.principal) === undefined ? "person" : "main",
    text: textsOf(message).join("\n"),
    images: message.content.filter((block) => block.type === "image").length,
    tools: [],
  }
}

export function spokenLines(spoken: SpokenMessage): readonly string[] {
  return [
    ...(spoken.text === "" ? [] : [spoken.text]),
    ...(spoken.images === 0
      ? []
      : [`[${counted(spoken.images, { one: "image", other: "images" })}]`]),
    ...(spoken.tools.length === 0 ? [] : [`[called: ${spoken.tools.join(", ")}]`]),
  ]
}

export const spokenText = (spoken: SpokenMessage): string => spokenLines(spoken).join("\n")
