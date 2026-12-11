import PostalMime, { decodeWords } from "postal-mime"
import { parseAddressList } from "../model/addresses"
import type { DraftBody, DraftContent } from "../model/draft"
import type { HeaderField, ReadAttachment, ReadMessage } from "../model/message"
import { htmlText } from "../model/reading"

export interface ParsedMessage {
  readonly message: ReadMessage
  readonly attachmentData: readonly Uint8Array[]
  readonly html?: string
}

const SHOWN = {
  from: "from",
  to: "to",
  cc: "cc",
  bcc: "bcc",
  replyTo: "reply-to",
  subject: "subject",
  date: "date",
  messageId: "message-id",
  inReplyTo: "in-reply-to",
  references: "references",
} as const

function bytesOf(content: ArrayBuffer | Uint8Array | string): Uint8Array {
  if (typeof content === "string") return new TextEncoder().encode(content)
  return content instanceof Uint8Array ? content : new Uint8Array(content)
}

export const decodeHeaderWords = (text: string): string => decodeWords(text)

const fieldsOf = (headers: readonly { readonly key: string; readonly value: string }[]) =>
  headers.map((header): HeaderField => ({ name: header.key, value: header.value.trim() }))

const plainText = (text: string) => text.replace(/\r\n/g, "\n").replace(/\n+$/, "")

function bodyOf(text: string | undefined, html: string | undefined): DraftBody {
  if (html !== undefined) return text === undefined ? { kind: "html" } : { kind: "alternative" }
  return text === undefined ? { kind: "empty" } : { kind: "plain", text: plainText(text) }
}

export async function parseDraft(raw: Uint8Array): Promise<DraftContent> {
  const email = await PostalMime.parse(raw, { attachmentEncoding: "arraybuffer" })
  return {
    fields: fieldsOf(email.headers),
    body: bodyOf(email.text, email.html),
    attachments: email.attachments.map((attachment) => ({
      ...(attachment.filename ? { filename: attachment.filename } : {}),
      mimeType: attachment.mimeType,
      ...(attachment.disposition ? { disposition: attachment.disposition } : {}),
      ...(attachment.contentId ? { contentId: attachment.contentId } : {}),
      data: bytesOf(attachment.content),
    })),
  }
}

export async function parseMessage(raw: Uint8Array): Promise<ParsedMessage> {
  const email = await PostalMime.parse(raw, { attachmentEncoding: "arraybuffer" })
  const fields = fieldsOf(email.headers)
  const shown: Record<string, string> = {}
  for (const [key, name] of Object.entries(SHOWN)) {
    const value = fields.find((field) => field.name === name)?.value
    if (value !== undefined) shown[key] = decodeWords(value).replace(/\s+/g, " ").trim()
  }
  const fromFields = fields.filter((field) => field.name === "from")
  const fromMailboxes =
    fromFields.length === 1 && fromFields[0] !== undefined
      ? parseAddressList(fromFields[0].value, decodeWords)
      : undefined
  const attachmentData = email.attachments.map((attachment) => bytesOf(attachment.content))
  const attachments: ReadAttachment[] = email.attachments.map((attachment, index) => ({
    index,
    filename: attachment.filename ?? `part-${index + 1}`,
    mimeType: attachment.mimeType,
    size: bytesOf(attachment.content).byteLength,
  }))
  const text = email.text ?? (email.html === undefined ? "" : htmlText(email.html))
  return {
    message: {
      fields,
      ...(fromMailboxes === undefined ? {} : { fromMailboxes }),
      ...shown,
      text: plainText(text),
      attachments,
    },
    attachmentData,
    ...(email.html === undefined ? {} : { html: email.html }),
  }
}
