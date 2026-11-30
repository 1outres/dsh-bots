import PostalMime, { decodeWords } from "postal-mime"
import { parseAddressList } from "../model/addresses"
import type { HeaderField, ReadAttachment, ReadMessage } from "../model/message"
import { htmlText } from "../model/reading"

export interface ParsedMessage {
  readonly message: ReadMessage
  readonly attachmentData: readonly Uint8Array[]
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

export async function parseMessage(raw: Uint8Array): Promise<ParsedMessage> {
  const email = await PostalMime.parse(raw, { attachmentEncoding: "arraybuffer" })
  const fields: HeaderField[] = email.headers.map((header) => ({
    name: header.key,
    value: header.value.trim(),
  }))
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
      text: text.replace(/\r\n/g, "\n").replace(/\n+$/, ""),
      attachments,
    },
    attachmentData,
  }
}
