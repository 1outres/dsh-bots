import type { ImapSession, OpenedFolder } from "../imap/contract"
import { untrusted } from "../kit/text"
import { parseMessage } from "../mime/parse"
import { type LoadedAttachment, sha256Of, withinAttachmentLimit } from "../model/attachments"
import type { ReadMessage } from "../model/message"
import { MAX_ORIGINAL_TEXT, type OriginalFacts } from "../model/outgoing"
import { sizeLabel } from "../model/preview"
import { formatMessageId, type MessageRef, openRef } from "./ids"
import type { MailService } from "./policy"

export const MAX_TEXT = 20_000
export const MAX_MESSAGE_BYTES = 40 * 1024 * 1024

export interface MailItem {
  readonly id: string
  readonly ref: MessageRef
  readonly flags: readonly string[]
  readonly internalDate: number
  readonly message: ReadMessage
}

export interface MailContent extends MailItem {
  readonly attachmentData: readonly Uint8Array[]
  readonly raw: Uint8Array
  readonly html?: string
}

export async function readContent(
  imap: ImapSession,
  ref: MessageRef,
  mode: "read" | "write" = "read",
): Promise<MailContent> {
  await openRef(imap, ref, mode)
  return readOpenContent(imap, ref)
}

export async function readOpenContent(imap: ImapSession, ref: MessageRef): Promise<MailContent> {
  const fetched = await imap.source(ref.uid, MAX_MESSAGE_BYTES)
  const id = formatMessageId(ref)
  if (fetched === undefined) throw new Error(`there is no message ${id} any more`)
  const parsed = await parseMessage(fetched.raw)
  return {
    id,
    ref,
    flags: fetched.flags,
    internalDate: fetched.internalDate,
    message: parsed.message,
    attachmentData: parsed.attachmentData,
    raw: fetched.raw,
    ...(parsed.html === undefined ? {} : { html: parsed.html }),
  }
}

export async function readItems(
  imap: ImapSession,
  folder: OpenedFolder,
  uids: readonly number[],
): Promise<MailItem[]> {
  const fetched = await imap.headers(uids)
  const items: MailItem[] = []
  for (const message of fetched) {
    const ref = { folder: folder.path, uidValidity: folder.uidValidity, uid: message.uid }
    items.push({
      id: formatMessageId(ref),
      ref,
      flags: message.flags,
      internalDate: message.internalDate,
      message: (await parseMessage(message.raw)).message,
    })
  }
  return items
}

export async function readItem(imap: ImapSession, ref: MessageRef): Promise<MailItem> {
  const folder = await openRef(imap, ref, "read")
  const [item] = await readItems(imap, folder, [ref.uid])
  if (item === undefined || item.ref.uid !== ref.uid) {
    throw new Error(`there is no message ${formatMessageId(ref)} any more`)
  }
  return item
}

const unread = (item: MailItem) => !item.flags.includes("\\Seen")
const starred = (item: MailItem) => item.flags.includes("\\Flagged")

export function stateOf(item: MailItem): string {
  return [unread(item) ? "unread" : "read", ...(starred(item) ? ["starred"] : [])].join(", ")
}

export function summaryOf(item: MailItem) {
  return {
    id: item.id,
    folder: item.ref.folder,
    from: item.message.from ?? null,
    to: item.message.to ?? null,
    subject: item.message.subject ?? null,
    date: item.message.date ?? null,
    messageId: item.message.messageId ?? null,
    unread: unread(item),
    starred: starred(item),
  }
}

export function messageText(item: MailItem, service: MailService): string {
  const { message } = item
  const text =
    message.text.length > MAX_TEXT ? `${message.text.slice(0, MAX_TEXT)}\n[… cut]` : message.text
  return [
    `id ${item.id} · folder ${item.ref.folder} · ${stateOf(item)}`,
    untrusted(
      `email ${item.id}`,
      [
        `From: ${message.from ?? ""}`,
        `To: ${message.to ?? ""}`,
        ...(message.cc === undefined ? [] : [`Cc: ${message.cc}`]),
        `Date: ${message.date ?? ""}`,
        `Subject: ${message.subject ?? ""}`,
        "",
        text,
      ].join("\n"),
    ),
    ...(message.attachments.length === 0
      ? []
      : [
          `Attachments (save one with ${service.id}_get_attachment): ${message.attachments
            .map(
              (attachment) =>
                `${attachment.index + 1}. ${attachment.filename} (${attachment.mimeType}, ${sizeLabel(attachment.size)})`,
            )
            .join("; ")}`,
        ]),
  ].join("\n")
}

export function originalOfItem(item: MailItem, withText: boolean): OriginalFacts {
  const { message } = item
  if (withText && message.text.length > MAX_ORIGINAL_TEXT) {
    throw new Error(`the message's text is longer than ${MAX_ORIGINAL_TEXT} characters`)
  }
  return {
    id: item.id,
    ...(message.messageId === undefined ? {} : { messageId: message.messageId }),
    ...(message.references === undefined ? {} : { references: message.references }),
    subject: message.subject ?? "",
    from: message.from ?? "",
    ...(message.replyTo === undefined ? {} : { replyTo: message.replyTo }),
    to: message.to ?? "",
    cc: message.cc ?? "",
    date: message.date ?? "",
    ...(withText ? { text: message.text } : {}),
  }
}

export function forwardedOf(content: MailContent): LoadedAttachment[] {
  withinAttachmentLimit(content.message.attachments)
  return content.message.attachments.map((attachment) => {
    const data = content.attachmentData[attachment.index]
    if (data === undefined)
      throw new Error(`attachment ${attachment.index + 1} of ${content.id} has no data`)
    return {
      fact: {
        source: { kind: "forwarded", index: attachment.index },
        filename: attachment.filename,
        mimeType: attachment.mimeType,
        size: data.byteLength,
        sha256: sha256Of(data),
      },
      data,
    }
  })
}

export function threadIdsOf(message: ReadMessage): string[] {
  const ids = [
    message.messageId,
    message.inReplyTo,
    ...(message.references ?? "").split(/\s+/),
  ].filter((id): id is string => id !== undefined && /^<[^<>\s]+>$/.test(id))
  return [...new Set(ids)]
}
