import type { gmail_v1 } from "@googleapis/gmail"
import {
  buildMime,
  type DraftContent,
  type DraftSnapshot,
  draftOutgoing,
  type LoadedAttachment,
  MAX_ORIGINAL_TEXT,
  type MimeAttachment,
  type MimeOptions,
  mimeMessageOf,
  type OriginalFacts,
  type Outgoing,
  sha256Of,
  withinAttachmentLimit,
} from "@loutres/dsh-bot-mail"
import { googleStatus } from "../google"
import { draftContentOf, readMessage } from "./message"

const GMAIL_UPLOAD: MimeOptions = { bcc: "header", stamp: { kind: "server" } }

export function rawOf(mime: string): string {
  return Buffer.from(mime, "utf8").toString("base64url")
}

export async function downloadAttachment(
  gmail: gmail_v1.Gmail,
  messageId: string,
  attachmentId: string,
): Promise<Uint8Array> {
  const response = await gmail.users.messages.attachments.get({
    userId: "me",
    messageId,
    id: attachmentId,
  })
  return Buffer.from(response.data.data ?? "", "base64url")
}

export async function readOriginal(
  gmail: gmail_v1.Gmail,
  messageId: string,
  withText: boolean,
): Promise<OriginalFacts> {
  const response = await gmail.users.messages.get({ userId: "me", id: messageId, format: "full" })
  const message = readMessage(response.data)
  if (withText && message.text.length > MAX_ORIGINAL_TEXT) {
    throw new Error(`the message's text is longer than ${MAX_ORIGINAL_TEXT} characters`)
  }
  return {
    id: message.id,
    threadId: message.threadId,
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

export async function forwardedAttachments(
  gmail: gmail_v1.Gmail,
  messageId: string,
): Promise<LoadedAttachment[]> {
  const response = await gmail.users.messages.get({ userId: "me", id: messageId, format: "full" })
  const message = readMessage(response.data)
  withinAttachmentLimit(message.attachments)
  const loaded: LoadedAttachment[] = []
  for (const [index, attachment] of message.attachments.entries()) {
    const data = await downloadAttachment(gmail, messageId, attachment.attachmentId)
    loaded.push({
      fact: {
        source: { kind: "forwarded", index },
        filename: attachment.filename,
        mimeType: attachment.mimeType,
        size: data.byteLength,
        sha256: sha256Of(data),
      },
      data,
    })
  }
  return loaded
}

export function mimeOf(message: Outgoing, attachments: readonly MimeAttachment[]): string {
  return buildMime(mimeMessageOf(message, attachments), GMAIL_UPLOAD)
}

export async function sendMime(
  gmail: gmail_v1.Gmail,
  upload: { readonly rootUrl: string },
  mime: string,
  threadId: string | undefined,
) {
  const response = await gmail.users.messages.send(
    {
      userId: "me",
      requestBody: threadId === undefined ? {} : { threadId },
      media: { mimeType: "message/rfc822", body: mime },
    },
    { rootUrl: upload.rootUrl },
  )
  return { id: response.data.id ?? "", threadId: response.data.threadId ?? "" }
}
export interface GmailDraft {
  readonly snapshot: DraftSnapshot
  readonly content: DraftContent
}

export async function readDraft(
  gmail: gmail_v1.Gmail,
  draftId: string,
  own: string,
): Promise<GmailDraft | undefined> {
  let draft: gmail_v1.Schema$Draft
  try {
    draft = (await gmail.users.drafts.get({ userId: "me", id: draftId, format: "full" })).data
  } catch (error) {
    if (googleStatus(error) === 404) return undefined
    throw error
  }
  const message = draft.message ?? {}
  const messageId = message.id
  if (!messageId) throw new Error(`Gmail sent draft ${draftId} without its message id`)
  const content = await draftContentOf(message, (attachmentId) =>
    downloadAttachment(gmail, messageId, attachmentId),
  )
  return {
    content,
    snapshot: {
      draft: { id: draftId, revision: messageId },
      message: draftOutgoing(content, {
        own: [own],
        decodeWords: (text) => text,
        selfReference: { kind: "none" },
      }),
    },
  }
}

export async function sendDraftMime(
  gmail: gmail_v1.Gmail,
  upload: { readonly rootUrl: string },
  draftId: string,
  mime: string,
  threadId: string | undefined,
) {
  const response = await gmail.users.drafts.send(
    {
      userId: "me",
      requestBody: { id: draftId, message: threadId === undefined ? {} : { threadId } },
      media: { mimeType: "message/rfc822", body: mime },
    },
    { rootUrl: upload.rootUrl },
  )
  return { id: response.data.id ?? "", threadId: response.data.threadId ?? "" }
}

export async function forwardedAttachment(
  gmail: gmail_v1.Gmail,
  messageId: string,
  index: number,
  filename: string,
): Promise<Uint8Array> {
  const response = await gmail.users.messages.get({ userId: "me", id: messageId, format: "full" })
  const attachment = readMessage(response.data).attachments[index]
  if (attachment?.filename !== filename) {
    throw new Error(
      `${filename} is no longer attachment ${index + 1} of the message, so nothing was sent`,
    )
  }
  return downloadAttachment(gmail, messageId, attachment.attachmentId)
}
