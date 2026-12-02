import type { BotInteraction } from "../../shared/interactions"
import { formatBytes } from "../channels/inbound"
import { firstPage, OVERVIEW_CHARS, type TextPage } from "../paging/pages"
import { pageText, type ReadOn } from "../paging/texts"
import { counted } from "../plural"
import { spokenMessageOf, type TranscriptMessage, textsOf } from "../spoken-messages"
import { attachmentOf } from "./deliverables"
import { MAIN_MESSAGE_SOURCES } from "./messages"

export type TranscriptSpeaker = "owner" | "main" | "notice" | "assistant" | "tool"

export interface TranscriptTool {
  readonly name: string
  readonly input?: string
}

export interface TranscriptAttachment {
  readonly kind: "image" | "file"
  readonly id: string
  readonly name?: string
  readonly bytes: number
}

interface TranscriptParts {
  readonly id: string
  readonly speaker: TranscriptSpeaker
  readonly tool?: TranscriptTool
  readonly failed?: true
  readonly attachments?: readonly TranscriptAttachment[]
}

export interface TranscriptText extends TranscriptParts {
  readonly text: string
}

export interface TranscriptEntry extends TranscriptParts {
  readonly page: TextPage
}

export interface Transcript {
  readonly entries: readonly TranscriptEntry[]
  readonly omitted: number
  readonly cursor?: string
}

const INPUT_VALUE_CHARS = 60
const INPUT_CHARS = 200

const SPOKEN_SPEAKERS = { person: "owner", main: "main" } as const

const clip = (text: string, max: number) => {
  const points = [...text]
  return points.length > max ? `${points.slice(0, max - 1).join("")}…` : text
}

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim()

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

export function toolInputOf(raw: string): string {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return clip(oneLine(raw), INPUT_CHARS)
  }
  if (!isRecord(parsed)) return clip(oneLine(raw), INPUT_CHARS)
  const pairs = Object.entries(parsed).map(
    ([key, value]) => `${key}=${clip(oneLine(JSON.stringify(value)), INPUT_VALUE_CHARS)}`,
  )
  return clip(pairs.join(", "), INPUT_CHARS)
}

function attachmentsOf(message: TranscriptMessage): Pick<TranscriptParts, "attachments"> {
  const attachments = message.content.flatMap((block): TranscriptAttachment[] => {
    const held = attachmentOf(block)
    if (held === undefined) return []
    return [
      {
        kind: held.kind,
        id: held.id,
        ...(held.name === undefined ? {} : { name: held.name }),
        bytes: held.bytes,
      },
    ]
  })
  return attachments.length === 0 ? {} : { attachments }
}

type CallIndex = ReadonlyMap<string, TranscriptTool>

function callsOf(messages: readonly TranscriptMessage[]): CallIndex {
  const calls = new Map<string, TranscriptTool>()
  for (const message of messages) {
    if (message.role !== "assistant") continue
    for (const block of message.content) {
      if (block.type !== "tool-call" || block.id === undefined || block.name === undefined) continue
      calls.set(block.id, {
        name: block.name,
        ...(block.arguments === undefined ? {} : { input: toolInputOf(block.arguments) }),
      })
    }
  }
  return calls
}

function toolTextOf(message: TranscriptMessage, calls: CallIndex): TranscriptText {
  const tool = message.toolCallId === undefined ? undefined : calls.get(message.toolCallId)
  return {
    id: message.id,
    speaker: "tool",
    ...(tool === undefined ? {} : { tool }),
    ...(message.isError === true ? { failed: true as const } : {}),
    ...attachmentsOf(message),
    text: textsOf(message).join("\n"),
  }
}

function textOf(message: TranscriptMessage, calls: CallIndex): TranscriptText | undefined {
  switch (message.role) {
    case "assistant": {
      const text = textsOf(message).join("\n")
      return text === "" ? undefined : { id: message.id, speaker: "assistant", text }
    }
    case "tool":
      return toolTextOf(message, calls)
    case "user":
      break
    default:
      return undefined
  }
  const spoken = spokenMessageOf(message)
  if (spoken !== undefined && spoken.speaker !== "bot") {
    return {
      id: message.id,
      speaker: SPOKEN_SPEAKERS[spoken.speaker],
      ...attachmentsOf(message),
      text: textsOf(message).join("\n"),
    }
  }
  const { source } = message
  if (MAIN_MESSAGE_SOURCES.includes(source.kind)) {
    const [, ...body] = textsOf(message)
    return { id: message.id, speaker: "main", text: body.join("\n") }
  }
  if (source.form === "notice" && typeof source.summary === "string") {
    return { id: message.id, speaker: "notice", text: source.summary }
  }
  return undefined
}

const overviewOf = ({ text, ...parts }: TranscriptText): TranscriptEntry => ({
  ...parts,
  page: firstPage(text, OVERVIEW_CHARS),
})

export function transcriptOf(
  messages: readonly TranscriptMessage[],
  options: { readonly after?: string; readonly limit: number },
): Transcript {
  let start = 0
  if (options.after !== undefined) {
    const at = messages.findIndex((message) => message.id === options.after)
    if (at < 0) throw new Error(`after: "${options.after}" is not a message of this session`)
    start = at + 1
  }
  const calls = callsOf(messages)
  const entries = messages.slice(start).flatMap((message) => textOf(message, calls) ?? [])
  const kept = entries.slice(-options.limit)
  const last = messages.at(-1)
  return {
    entries: kept.map(overviewOf),
    omitted: entries.length - kept.length,
    ...(last === undefined ? {} : { cursor: last.id }),
  }
}

export function transcriptTextOf(
  messages: readonly TranscriptMessage[],
  messageId: string,
): TranscriptText | undefined {
  const message = messages.find((candidate) => candidate.id === messageId)
  return message === undefined ? undefined : textOf(message, callsOf(messages))
}

export interface ReadPlace {
  readonly sessionId: string
  readonly subagent?: string
}

export const messageReadOn = (place: ReadPlace, messageId: string): ReadOn => ({
  tool: "session_read",
  args: {
    session_id: place.sessionId,
    ...(place.subagent === undefined ? {} : { subagent: place.subagent }),
    message_id: messageId,
  },
})

export const planReadOn = (sessionId: string, interactionId: string): ReadOn => ({
  tool: "session_read",
  args: { session_id: sessionId, interaction_id: interactionId },
})

export function describeInteraction(sessionId: string, interaction: BotInteraction): string {
  switch (interaction.kind) {
    case "question":
      return [
        `- interaction ${interaction.id}: questions`,
        ...interaction.questions.map((question) => {
          const options = question.options.map((option) => option.label).join(" | ")
          return `  - [${question.id}] ${question.question}${options === "" ? "" : ` (options: ${options}${question.multiSelect ? "; several allowed" : ""})`}`
        }),
      ].join("\n")
    case "plan-review":
      return `- interaction ${interaction.id}: plan review — ${interaction.question}\n${pageText(
        firstPage(interaction.plan, OVERVIEW_CHARS),
        planReadOn(sessionId, interaction.id),
      )}`
    case "approval":
      return `- interaction ${interaction.id}: approval (your owner answers it in the Web UI)`
  }
}

const SPEAKERS: { readonly [Speaker in TranscriptSpeaker]: string } = {
  owner: "owner",
  main: "you (Main)",
  notice: "notice",
  assistant: "session",
  tool: "tool",
}

function headerOf(entry: TranscriptParts): string {
  if (entry.speaker !== "tool") return `--- ${SPEAKERS[entry.speaker]} [${entry.id}]`
  const name = entry.tool === undefined ? "" : ` ${entry.tool.name}`
  const failed = entry.failed === true ? " (failed)" : ""
  const input =
    entry.tool?.input === undefined || entry.tool.input === "" ? "" : `: ${entry.tool.input}`
  return `--- tool${name} [${entry.id}]${failed}${input}`
}

const attachmentLine = (attachment: TranscriptAttachment) =>
  `[${attachment.kind}${attachment.name === undefined ? "" : ` ${attachment.name}`}, ${formatBytes(attachment.bytes)}, attachment ${attachment.id}]`

export const renderEntry = (place: ReadPlace, entry: TranscriptEntry): string =>
  [
    headerOf(entry),
    ...(entry.page.total === 0 && entry.attachments !== undefined
      ? []
      : [pageText(entry.page, messageReadOn(place, entry.id))]),
    ...(entry.attachments ?? []).map(attachmentLine),
  ].join("\n")

export function renderTranscript(place: ReadPlace, transcript: Transcript): string {
  const lines = transcript.entries.map((entry) => renderEntry(place, entry))
  return [
    ...(transcript.omitted > 0
      ? [
          `(${counted(transcript.omitted, { one: "earlier message", other: "earlier messages" })} left out)`,
        ]
      : []),
    ...(lines.length === 0 ? ["(no new messages)"] : lines),
  ].join("\n")
}
