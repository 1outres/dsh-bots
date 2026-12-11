import { type DraftBody, type DraftContent, type DraftPart, htmlText } from "@1outres/dsh-bot-mail"
import type { gmail_v1 } from "@googleapis/gmail"

export interface ReadMessage {
  readonly id: string
  readonly threadId: string
  readonly labelIds: readonly string[]
  readonly from?: string
  readonly to?: string
  readonly cc?: string
  readonly bcc?: string
  readonly replyTo?: string
  readonly subject?: string
  readonly date?: string
  readonly messageId?: string
  readonly references?: string
  readonly authenticationResults?: string
  readonly snippet: string
  readonly internalDate?: number
  readonly text: string
  readonly attachments: readonly ReadAttachment[]
}

export interface ReadAttachment {
  readonly attachmentId: string
  readonly filename: string
  readonly mimeType: string
  readonly size: number
}

type Part = gmail_v1.Schema$MessagePart

function header(part: Part | undefined, name: string): string | undefined {
  const value = part?.headers?.find(
    (item) => item.name?.toLowerCase() === name.toLowerCase(),
  )?.value
  return value === null || value === undefined ? undefined : value
}

function decode(data: string | null | undefined, charset: string | undefined): string {
  if (data === null || data === undefined) return ""
  return decodeBytes(Buffer.from(data, "base64url"), charset)
}

function decodeBytes(bytes: Uint8Array, charset: string | undefined): string {
  try {
    return new TextDecoder(charset ?? "utf-8").decode(bytes)
  } catch {
    return new TextDecoder("utf-8").decode(bytes)
  }
}

function charsetOf(part: Part): string | undefined {
  return /charset="?([^";]+)"?/i.exec(header(part, "Content-Type") ?? "")?.[1]
}

function walk(part: Part | undefined, visit: (part: Part) => void) {
  if (part === undefined) return
  visit(part)
  for (const child of part.parts ?? []) walk(child, visit)
}

export function readMessage(message: gmail_v1.Schema$Message): ReadMessage {
  let plain: string | undefined
  let html: string | undefined
  const attachments: ReadAttachment[] = []
  walk(message.payload ?? undefined, (part) => {
    const type = (part.mimeType ?? "").toLowerCase()
    const attachmentId = part.body?.attachmentId
    if (part.filename && attachmentId) {
      attachments.push({
        attachmentId,
        filename: part.filename,
        mimeType: part.mimeType ?? "application/octet-stream",
        size: part.body?.size ?? 0,
      })
      return
    }
    if (type === "text/plain" && plain === undefined)
      plain = decode(part.body?.data, charsetOf(part))
    if (type === "text/html" && html === undefined) html = decode(part.body?.data, charsetOf(part))
  })
  const top = message.payload ?? undefined
  const optional = (name: string, value: string | undefined) =>
    value === undefined ? {} : { [name]: value }
  return {
    id: message.id ?? "",
    threadId: message.threadId ?? "",
    labelIds: message.labelIds ?? [],
    ...optional("from", header(top, "From")),
    ...optional("to", header(top, "To")),
    ...optional("cc", header(top, "Cc")),
    ...optional("bcc", header(top, "Bcc")),
    ...optional("replyTo", header(top, "Reply-To")),
    ...optional("subject", header(top, "Subject")),
    ...optional("date", header(top, "Date")),
    ...optional("messageId", header(top, "Message-ID") ?? header(top, "Message-Id")),
    ...optional("references", header(top, "References")),
    ...optional("authenticationResults", header(top, "Authentication-Results")),
    snippet: message.snippet ?? "",
    ...(message.internalDate ? { internalDate: Number(message.internalDate) } : {}),
    text: plain ?? (html === undefined ? "" : htmlText(html)),
    attachments,
  }
}

export function htmlOf(message: gmail_v1.Schema$Message): string | undefined {
  let html: string | undefined
  walk(message.payload ?? undefined, (part) => {
    if (html !== undefined) return
    if ((part.mimeType ?? "").toLowerCase() !== "text/html") return
    if (part.filename || part.body?.attachmentId) return
    html = decode(part.body?.data, charsetOf(part))
  })
  return html
}

export type Download = (attachmentId: string) => Promise<Uint8Array>

interface DraftParts {
  readonly plain: string[]
  readonly attachments: DraftPart[]
  html: boolean
  alternative: boolean
}

async function dataOf(part: Part, download: Download): Promise<Uint8Array> {
  const attachmentId = part.body?.attachmentId
  if (attachmentId) return download(attachmentId)
  return Buffer.from(part.body?.data ?? "", "base64url")
}

async function visitDraft(part: Part, found: DraftParts, download: Download): Promise<void> {
  const type = (part.mimeType ?? "").toLowerCase()
  if (type.startsWith("multipart/")) {
    if (type === "multipart/alternative") found.alternative = true
    for (const child of part.parts ?? []) await visitDraft(child, found, download)
    return
  }
  const disposition = header(part, "Content-Disposition")?.split(";")[0]?.trim().toLowerCase()
  const contentId = header(part, "Content-ID")
  const body = !part.filename && disposition !== "attachment" && contentId === undefined
  if (body && type === "text/html") {
    found.html = true
    return
  }
  if (body && type === "text/plain") {
    found.plain.push(decodeBytes(await dataOf(part, download), charsetOf(part)))
    return
  }
  found.attachments.push({
    ...(part.filename ? { filename: part.filename } : {}),
    mimeType: part.mimeType ?? "",
    ...(disposition ? { disposition } : {}),
    ...(contentId === undefined ? {} : { contentId }),
    data: await dataOf(part, download),
  })
}

function draftBodyOf(found: DraftParts): DraftBody {
  if (found.html) {
    return found.alternative || found.plain.length > 0 ? { kind: "alternative" } : { kind: "html" }
  }
  return found.plain.length === 0
    ? { kind: "empty" }
    : { kind: "plain", text: found.plain.join("\n") }
}

export async function draftContentOf(
  message: gmail_v1.Schema$Message,
  download: Download,
): Promise<DraftContent> {
  const found: DraftParts = { plain: [], attachments: [], html: false, alternative: false }
  const top = message.payload ?? undefined
  if (top !== undefined) await visitDraft(top, found, download)
  return {
    fields: (top?.headers ?? []).map((item) => ({
      name: (item.name ?? "").toLowerCase(),
      value: (item.value ?? "").trim(),
    })),
    ...(message.threadId ? { threadId: message.threadId } : {}),
    body: draftBodyOf(found),
    attachments: found.attachments,
  }
}

export const METADATA_HEADERS = [
  "From",
  "To",
  "Cc",
  "Subject",
  "Date",
  "Message-ID",
  "Authentication-Results",
]
