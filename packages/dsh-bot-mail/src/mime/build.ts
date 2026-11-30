import { createHash } from "node:crypto"
import type { Mailbox } from "../model/addresses"
import type { Outgoing } from "../model/outgoing"

export interface MimeAttachment {
  readonly filename: string
  readonly mimeType: string
  readonly data: Uint8Array
}

export interface ClientStamp {
  readonly kind: "client"
  readonly date: number
  readonly messageId: string
}

export type MimeStamp = { readonly kind: "server" } | ClientStamp

export interface MimeOptions {
  readonly bcc: "header" | "envelope"
  readonly stamp: MimeStamp
}

export interface MimeMessage {
  readonly from: Mailbox
  readonly to: readonly Mailbox[]
  readonly cc: readonly Mailbox[]
  readonly bcc: readonly Mailbox[]
  readonly subject: string
  readonly body: string
  readonly inReplyTo?: string
  readonly references?: readonly string[]
  readonly attachments: readonly MimeAttachment[]
}

const CRLF = "\r\n"
const ASCII_TEXT = /^[\x20-\x7e]*$/
const ATOM_TEXT = /^[A-Za-z0-9!#$%&'*+\-/=?^_`{|}~ ]*$/
const MESSAGE_ID = /^<[^<>\s]+>$/
const MEDIA_TYPE = /^[A-Za-z0-9][\w!#$&^.+-]*\/[A-Za-z0-9][\w!#$&^.+-]*$/

function base64Lines(data: Uint8Array): string {
  const text = Buffer.from(data).toString("base64")
  const lines: string[] = []
  for (let index = 0; index < text.length; index += 76) lines.push(text.slice(index, index + 76))
  return lines.join(CRLF)
}

function encodedWords(text: string): string {
  const words: string[] = []
  let chunk = ""
  for (const char of text) {
    if (Buffer.byteLength(chunk + char) > 45) {
      words.push(chunk)
      chunk = ""
    }
    chunk += char
  }
  if (chunk !== "" || words.length === 0) words.push(chunk)
  return words.map((word) => `=?UTF-8?B?${Buffer.from(word).toString("base64")}?=`).join(`${CRLF} `)
}

export function headerText(text: string): string {
  return ASCII_TEXT.test(text) && text.length <= 900 ? text : encodedWords(text)
}

function displayName(name: string): string {
  if (!ASCII_TEXT.test(name)) return encodedWords(name)
  return ATOM_TEXT.test(name) ? name : `"${name.replace(/(["\\])/g, "\\$1")}"`
}

export function mailboxHeader(mailbox: Mailbox): string {
  return mailbox.name === undefined
    ? mailbox.address
    : `${displayName(mailbox.name)} <${mailbox.address}>`
}

function addressHeader(name: string, list: readonly Mailbox[]): string[] {
  return list.length === 0 ? [] : [`${name}: ${list.map(mailboxHeader).join(`,${CRLF} `)}`]
}

function fileParameter(name: string, filename: string): string {
  if (ASCII_TEXT.test(filename) && !/["\\]/.test(filename)) return `${name}="${filename}"`
  return `${name}*=UTF-8''${encodeURIComponent(filename).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)}`
}

const textPart = (body: string) =>
  [
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    base64Lines(Buffer.from(body.replace(/\r?\n/g, CRLF), "utf8")),
  ].join(CRLF)

function attachmentPart(attachment: MimeAttachment): string {
  if (!isMediaType(attachment.mimeType)) {
    throw new Error(`"${attachment.mimeType}" is not a media type`)
  }
  return [
    `Content-Type: ${attachment.mimeType}; ${fileParameter("name", attachment.filename)}`,
    `Content-Disposition: attachment; ${fileParameter("filename", attachment.filename)}`,
    "Content-Transfer-Encoding: base64",
    "",
    base64Lines(attachment.data),
  ].join(CRLF)
}

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

export function mailDate(ms: number): string {
  const date = new Date(ms)
  if (Number.isNaN(date.getTime())) throw new Error(`${ms} is not a time`)
  const two = (value: number) => String(value).padStart(2, "0")
  return `${DAYS[date.getUTCDay()]}, ${two(date.getUTCDate())} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()} ${two(date.getUTCHours())}:${two(date.getUTCMinutes())}:${two(date.getUTCSeconds())} +0000`
}

export function isMessageId(value: string): boolean {
  return MESSAGE_ID.test(value)
}

export function isMediaType(value: string): boolean {
  return MEDIA_TYPE.test(value)
}

function stampHeaders(stamp: MimeStamp): string[] {
  if (stamp.kind === "server") return []
  if (!MESSAGE_ID.test(stamp.messageId)) {
    throw new Error(`"${stamp.messageId}" is not a Message-ID`)
  }
  return [`Date: ${mailDate(stamp.date)}`, `Message-ID: ${stamp.messageId}`]
}

export function buildMime(message: MimeMessage, options: MimeOptions): string {
  for (const id of [message.inReplyTo, ...(message.references ?? [])]) {
    if (id !== undefined && !MESSAGE_ID.test(id)) throw new Error(`"${id}" is not a Message-ID`)
  }
  const headers = [
    ...stampHeaders(options.stamp),
    `From: ${mailboxHeader(message.from)}`,
    ...addressHeader("To", message.to),
    ...addressHeader("Cc", message.cc),
    ...(options.bcc === "header" ? addressHeader("Bcc", message.bcc) : []),
    `Subject: ${headerText(message.subject)}`,
    ...(message.inReplyTo === undefined ? [] : [`In-Reply-To: ${message.inReplyTo}`]),
    ...(message.references === undefined || message.references.length === 0
      ? []
      : [`References: ${message.references.join(`${CRLF} `)}`]),
    "MIME-Version: 1.0",
  ]
  if (message.attachments.length === 0) return [...headers, textPart(message.body)].join(CRLF)
  const digest = createHash("sha256").update(message.body)
  for (const attachment of message.attachments)
    digest.update(attachment.filename).update(attachment.data)
  const boundary = `=_dsh_${digest.digest("hex").slice(0, 32)}`
  const parts = [textPart(message.body), ...message.attachments.map(attachmentPart)]
  return [
    ...headers,
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    "",
    ...parts.flatMap((part) => [`--${boundary}`, part]),
    `--${boundary}--`,
    "",
  ].join(CRLF)
}

export function mimeMessageOf(
  message: Outgoing,
  attachments: readonly MimeAttachment[],
): MimeMessage {
  return {
    from: message.from,
    to: message.to,
    cc: message.cc,
    bcc: message.bcc,
    subject: message.subject,
    body: message.body,
    ...(message.inReplyTo === undefined ? {} : { inReplyTo: message.inReplyTo }),
    ...(message.references === undefined ? {} : { references: message.references }),
    attachments,
  }
}
