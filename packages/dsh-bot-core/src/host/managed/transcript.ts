import type { BotInteraction } from "../../shared/interactions"
import { firstPage, OVERVIEW_CHARS, type TextPage } from "../paging/pages"
import { pageText, type ReadOn } from "../paging/texts"
import { counted } from "../plural"
import { spokenMessageOf, spokenText, type TranscriptMessage, textsOf } from "../spoken-messages"
import { MAIN_MESSAGE_SOURCES } from "./messages"

export type TranscriptSpeaker = "owner" | "main" | "notice" | "assistant"

export interface TranscriptText {
  readonly id: string
  readonly speaker: TranscriptSpeaker
  readonly text: string
}

export interface TranscriptEntry {
  readonly id: string
  readonly speaker: TranscriptSpeaker
  readonly page: TextPage
}

export interface Transcript {
  readonly entries: readonly TranscriptEntry[]
  readonly omitted: number
  readonly cursor?: string
}

const SPOKEN_SPEAKERS = { person: "owner", main: "main", bot: "assistant" } as const

function textOf(message: TranscriptMessage): TranscriptText | undefined {
  const spoken = spokenMessageOf(message)
  if (spoken !== undefined) {
    return { id: message.id, speaker: SPOKEN_SPEAKERS[spoken.speaker], text: spokenText(spoken) }
  }
  if (message.role !== "user") return undefined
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

const overviewOf = (text: TranscriptText): TranscriptEntry => ({
  id: text.id,
  speaker: text.speaker,
  page: firstPage(text.text, OVERVIEW_CHARS),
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
  const entries = messages.slice(start).flatMap((message) => textOf(message) ?? [])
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
  return message === undefined ? undefined : textOf(message)
}

export const messageReadOn = (sessionId: string, messageId: string): ReadOn => ({
  tool: "session_read",
  args: { session_id: sessionId, message_id: messageId },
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
}

export const renderEntry = (sessionId: string, entry: TranscriptEntry): string =>
  `--- ${SPEAKERS[entry.speaker]} [${entry.id}]\n${pageText(entry.page, messageReadOn(sessionId, entry.id))}`

export function renderTranscript(sessionId: string, transcript: Transcript): string {
  const lines = transcript.entries.map((entry) => renderEntry(sessionId, entry))
  return [
    ...(transcript.omitted > 0
      ? [
          `(${counted(transcript.omitted, { one: "earlier message", other: "earlier messages" })} left out)`,
        ]
      : []),
    ...(lines.length === 0 ? ["(no new messages)"] : lines),
  ].join("\n")
}
