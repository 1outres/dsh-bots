import { oneLine } from "../kit/text"
import { type Mailbox, parseMailbox, parseMailboxes, readMailboxes, sameAddress } from "./addresses"

export interface AttachmentFact {
  readonly source:
    | { readonly kind: "file"; readonly path: string }
    | { readonly kind: "forwarded"; readonly index: number }
    | { readonly kind: "draft"; readonly index: number }
  readonly filename: string
  readonly mimeType: string
  readonly size: number
  readonly sha256: string
}

export interface OriginalFacts {
  readonly id: string
  readonly threadId?: string
  readonly messageId?: string
  readonly references?: string
  readonly subject: string
  readonly from: string
  readonly replyTo?: string
  readonly to: string
  readonly cc: string
  readonly date: string
  readonly text?: string
}

export interface Outgoing {
  readonly from: Mailbox
  readonly to: readonly Mailbox[]
  readonly cc: readonly Mailbox[]
  readonly bcc: readonly Mailbox[]
  readonly subject: string
  readonly body: string
  readonly inReplyTo?: string
  readonly references?: readonly string[]
  readonly threadId?: string
  readonly attachments: readonly AttachmentFact[]
}

export const MAX_ORIGINAL_TEXT = 100_000

const CONTROL = /[\p{Cc}\p{Cf}\u2028\u2029]/u

export function subjectOf(subject: string): string {
  if (CONTROL.test(subject)) throw new Error("the subject has a line break or control character")
  return subject.trim()
}

export function requireRecipients(message: Outgoing): Outgoing {
  if (message.to.length + message.cc.length + message.bcc.length === 0) {
    throw new Error("the message has no recipient")
  }
  return message
}

export interface SenderArguments {
  readonly from?: string
}

export interface SendArguments extends SenderArguments {
  readonly to: readonly string[]
  readonly cc?: readonly string[]
  readonly bcc?: readonly string[]
  readonly subject: string
  readonly body: string
}

export interface MessageArguments {
  readonly to?: readonly string[]
  readonly cc?: readonly string[]
  readonly bcc?: readonly string[]
  readonly subject: string
  readonly body: string
}

export function composeMessage(
  args: MessageArguments,
  from: string,
  attachments: readonly AttachmentFact[],
): Outgoing {
  return {
    from: parseMailbox(from),
    to: parseMailboxes(args.to, "to"),
    cc: parseMailboxes(args.cc, "cc"),
    bcc: parseMailboxes(args.bcc, "bcc"),
    subject: subjectOf(args.subject),
    body: args.body,
    attachments,
  }
}

export function composeSend(
  args: SendArguments,
  from: string,
  attachments: readonly AttachmentFact[],
): Outgoing {
  return requireRecipients(composeMessage(args, from, attachments))
}

const prefixed = (prefix: string, subject: string) =>
  new RegExp(`^${prefix}:\\s`, "i").test(subject)
    ? subject
    : `${prefix[0]?.toUpperCase()}${prefix.slice(1)}: ${subject}`

function unique(list: readonly Mailbox[], except: readonly string[]): Mailbox[] {
  const excluded = [...except]
  const seen: Mailbox[] = []
  for (const mailbox of list) {
    if (excluded.some((address) => sameAddress(address, mailbox.address))) continue
    excluded.push(mailbox.address)
    seen.push(mailbox)
  }
  return seen
}

function references(original: OriginalFacts): string[] {
  const previous = (original.references ?? "").split(/\s+/).filter((id) => /^<[^<>\s]+>$/.test(id))
  return original.messageId === undefined ? previous : [...previous, original.messageId]
}

function quoteOf(original: OriginalFacts): string {
  const quoted = (original.text ?? "")
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => (line === "" ? ">" : `> ${line}`))
    .join("\n")
  return `On ${original.date}, ${original.from} wrote:\n${quoted}`
}

export interface ReplyArguments extends SenderArguments {
  readonly body: string
  readonly reply_all: boolean
  readonly quote: boolean
  readonly cc?: readonly string[]
}

export function composeReply(
  args: ReplyArguments,
  from: string,
  own: readonly string[],
  original: OriginalFacts,
  attachments: readonly AttachmentFact[],
): Outgoing {
  const self = parseMailbox(from)
  const author = readMailboxes(original.replyTo ?? original.from)
  const theirTo = readMailboxes(original.to)
  const fromSelf = author.every((mailbox) =>
    own.some((address) => sameAddress(address, mailbox.address)),
  )
  const primary = fromSelf ? theirTo : author
  const to = unique(args.reply_all ? [...primary, ...theirTo] : primary, own)
  const cc = unique(
    [...(args.reply_all ? readMailboxes(original.cc) : []), ...parseMailboxes(args.cc, "cc")],
    [...own, ...to.map((mailbox) => mailbox.address)],
  )
  const ids = references(original)
  return requireRecipients({
    from: self,
    to,
    cc,
    bcc: [],
    subject: prefixed("re", oneLine(original.subject)),
    body: args.quote ? `${args.body}\n\n${quoteOf(original)}` : args.body,
    ...(original.messageId === undefined ? {} : { inReplyTo: original.messageId }),
    ...(ids.length === 0 ? {} : { references: ids }),
    ...(original.threadId === undefined ? {} : { threadId: original.threadId }),
    attachments,
  })
}

export interface ForwardArguments extends SenderArguments {
  readonly to: readonly string[]
  readonly cc?: readonly string[]
  readonly bcc?: readonly string[]
  readonly comment?: string
}

export function composeForward(
  args: ForwardArguments,
  from: string,
  original: OriginalFacts,
  attachments: readonly AttachmentFact[],
): Outgoing {
  const forwarded = [
    "---------- Forwarded message ---------",
    `From: ${original.from}`,
    `Date: ${original.date}`,
    `Subject: ${original.subject}`,
    `To: ${original.to}`,
    ...(original.cc === "" ? [] : [`Cc: ${original.cc}`]),
    "",
    original.text ?? "",
  ].join("\n")
  return requireRecipients({
    from: parseMailbox(from),
    to: parseMailboxes(args.to, "to"),
    cc: parseMailboxes(args.cc, "cc"),
    bcc: parseMailboxes(args.bcc, "bcc"),
    subject: prefixed("fwd", oneLine(original.subject)),
    body:
      args.comment === undefined || args.comment === ""
        ? forwarded
        : `${args.comment}\n\n${forwarded}`,
    attachments,
  })
}

const CHECKED_FACTS = ["messageId", "subject", "from", "threadId"] as const

export function originalChanges(shown: OriginalFacts, now: OriginalFacts): string[] {
  return CHECKED_FACTS.filter((key) => now[key] !== shown[key])
}

export interface DraftArguments extends MessageArguments, SenderArguments {
  readonly reply_to_message_id?: string
}

export function composeDraft(
  args: DraftArguments,
  from: string,
  own: readonly string[],
  original: OriginalFacts | undefined,
): Outgoing {
  const written = composeMessage(args, from, [])
  if (original === undefined) return written
  const reply = composeReply(
    { body: args.body, reply_all: false, quote: false },
    from,
    own,
    original,
    [],
  )
  return {
    ...reply,
    ...(args.to === undefined ? {} : { to: written.to }),
    cc: written.cc,
    bcc: written.bcc,
    subject: written.subject,
  }
}
