import { posix } from "node:path"
import { presentationOf } from "../channels/presented"
import type { LoggedEvent } from "../conversations/history"

export interface PresentedEntry {
  readonly id: string
  readonly path: string
  readonly name: string
  readonly description?: string
  readonly turn: number
}

export type AttachmentRef = Readonly<Record<string, unknown>>

export interface HeldAttachment {
  readonly kind: "image" | "file"
  readonly id: string
  readonly name?: string
  readonly bytes: number
  readonly ref: AttachmentRef
}

export type FetchSource =
  | {
      readonly kind: "image" | "file"
      readonly ref: AttachmentRef
      readonly name: string
      readonly bytes: number
    }
  | { readonly kind: "presented"; readonly file: PresentedEntry }

const PRESENTED_ID = /^presented-(\d+)-(\d+)$/

const IMAGE_EXTENSIONS: Readonly<Record<string, string>> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null

export function attachmentOf(block: unknown): HeldAttachment | undefined {
  if (!isRecord(block) || (block.type !== "image" && block.type !== "file")) return undefined
  const ref = block.attachment
  if (!isRecord(ref)) return undefined
  const { attachmentId, bytes, name } = ref
  if (typeof attachmentId !== "string" || typeof bytes !== "number") return undefined
  if (block.type === "file" && typeof name !== "string") return undefined
  return {
    kind: block.type,
    id: attachmentId,
    ...(typeof name === "string" ? { name } : {}),
    bytes,
    ref,
  }
}

const presentedId = (seq: number, index: number) => `presented-${seq}-${index + 1}`

function presentedAt(event: LoggedEvent): readonly PresentedEntry[] {
  const presentation = presentationOf(event)
  if (presentation === undefined) return []
  return presentation.files.map((file, index) => ({
    id: presentedId(event.seq, index),
    path: file.path,
    name: posix.basename(file.path),
    ...(file.description === undefined ? {} : { description: file.description }),
    turn: presentation.turn,
  }))
}

export const presentedIn = (events: readonly LoggedEvent[]): readonly PresentedEntry[] =>
  events.flatMap(presentedAt)

function messageOf(event: LoggedEvent): Record<string, unknown> | undefined {
  if (!isRecord(event.data)) return undefined
  if (event.type === "user/message") return event.data
  if (event.type === "assistant/message" || event.type === "tool/result") {
    return isRecord(event.data.message) ? event.data.message : undefined
  }
  return undefined
}

export function messageSeqIn(
  events: readonly LoggedEvent[],
  messageId: string,
): number | undefined {
  return events.find((event) => messageOf(event)?.id === messageId)?.seq
}

const blocksOf = (message: Record<string, unknown> | undefined): readonly unknown[] =>
  message !== undefined && Array.isArray(message.content) ? message.content : []

function nameOf(held: HeldAttachment): string {
  if (held.name !== undefined) return held.name
  const mediaType = held.ref.mediaType
  const extension = typeof mediaType === "string" ? IMAGE_EXTENSIONS[mediaType] : undefined
  return extension === undefined ? held.id : `${held.id}.${extension}`
}

function presentedSource(events: readonly LoggedEvent[], id: string): FetchSource | undefined {
  const match = PRESENTED_ID.exec(id)
  if (match === null) return undefined
  const seq = Number(match[1])
  const event = events.find((candidate) => candidate.seq === seq)
  const file = event === undefined ? undefined : presentedAt(event).find((entry) => entry.id === id)
  return file === undefined ? undefined : { kind: "presented", file }
}

export function fetchSourceIn(events: readonly LoggedEvent[], id: string): FetchSource | undefined {
  const presented = presentedSource(events, id)
  if (presented !== undefined) return presented
  for (const event of events) {
    for (const block of blocksOf(messageOf(event))) {
      const held = attachmentOf(block)
      if (held === undefined || held.id !== id) continue
      return { kind: held.kind, ref: held.ref, name: nameOf(held), bytes: held.bytes }
    }
  }
  return undefined
}
