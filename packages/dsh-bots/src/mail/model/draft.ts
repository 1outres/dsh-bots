import type { BotConnectorRecheck, ConnectorJson } from "@loutres/dsh-bot-core"
import { isMediaType, isMessageId } from "../mime/build"
import { type Mailbox, parseAddressList, sameAddress } from "./addresses"
import { sha256Of, withinAttachmentLimit } from "./attachments"
import { fieldsNamed, type HeaderField } from "./message"
import {
  type AttachmentFact,
  MAX_ORIGINAL_TEXT,
  type Outgoing,
  requireRecipients,
  subjectOf,
} from "./outgoing"

export type DraftBody =
  | { readonly kind: "plain"; readonly text: string }
  | { readonly kind: "html" }
  | { readonly kind: "alternative" }
  | { readonly kind: "empty" }

export interface DraftPart {
  readonly filename?: string
  readonly mimeType: string
  readonly disposition?: string
  readonly contentId?: string
  readonly data: Uint8Array
}

export interface DraftContent {
  readonly fields: readonly HeaderField[]
  readonly threadId?: string
  readonly body: DraftBody
  readonly attachments: readonly DraftPart[]
}

export type SelfReference =
  | { readonly kind: "none" }
  | { readonly kind: "stable-id"; readonly header: string; readonly domain: string }

export interface DraftRules {
  readonly own: readonly string[]
  readonly decodeWords: (text: string) => string
  readonly selfReference: SelfReference
}

export interface DraftSnapshot {
  readonly draft: { readonly id: string; readonly revision: string }
  readonly message: Outgoing
}

const LABELS: Readonly<Record<string, string>> = {
  from: "From",
  to: "To",
  cc: "Cc",
  bcc: "Bcc",
  subject: "Subject",
  "in-reply-to": "In-Reply-To",
  references: "References",
}

const unfold = (value: string) => value.replace(/\r?\n(?=[\t ])/g, "")

function single(content: DraftContent, name: string): string | undefined {
  const values = fieldsNamed(content, name)
  if (values.length > 1) throw new Error(`the draft has ${values.length} ${LABELS[name]} headers`)
  return values[0] === undefined ? undefined : unfold(values[0])
}

function fromOf(content: DraftContent, rules: DraftRules): Mailbox {
  const values = fieldsNamed(content, "from")
  const mailboxes =
    values.length === 1 && values[0] !== undefined
      ? parseAddressList(values[0], rules.decodeWords)
      : undefined
  const [from] = mailboxes ?? []
  if (from === undefined || mailboxes?.length !== 1) {
    throw new Error("the draft must have exactly one From mailbox")
  }
  if (!rules.own.some((address) => sameAddress(address, from.address))) {
    throw new Error(`${from.address} is not an address of this account`)
  }
  return from
}

function recipientsOf(content: DraftContent, rules: DraftRules, name: string): Mailbox[] {
  const value = single(content, name)
  if (value === undefined || value.trim() === "") return []
  const mailboxes = parseAddressList(value, rules.decodeWords)
  if (mailboxes === undefined) {
    throw new Error(`the ${LABELS[name]} header of the draft has an address that cannot be read`)
  }
  return mailboxes
}

function textOf(content: DraftContent): string {
  const { body } = content
  if (body.kind === "html") {
    throw new Error("the draft is written in HTML: only plain-text drafts can be sent this way")
  }
  if (body.kind === "alternative") {
    throw new Error("the draft has an HTML version: only plain-text drafts can be sent this way")
  }
  if (body.kind === "empty") throw new Error("the draft has no plain-text body")
  const text = body.text.replace(/\r\n/g, "\n")
  if (text.length > MAX_ORIGINAL_TEXT) {
    throw new Error(`the draft's text is longer than ${MAX_ORIGINAL_TEXT} characters`)
  }
  return text
}

function selfReferenceOf(content: DraftContent, rules: DraftRules): string | undefined {
  const rule = rules.selfReference
  if (rule.kind === "none") return undefined
  const values = fieldsNamed(content, rule.header.toLowerCase())
  if (values.length === 0) {
    throw new Error(`the draft has no ${rule.header} header, so its own reference cannot be found`)
  }
  if (values.length > 1) throw new Error(`the draft has ${values.length} ${rule.header} headers`)
  return `<${values[0]}@${rule.domain}>`
}

function replyHeadersOf(content: DraftContent, rules: DraftRules) {
  const inReplyTo = single(content, "in-reply-to")?.trim()
  if (inReplyTo !== undefined && !isMessageId(inReplyTo)) {
    throw new Error("the draft's In-Reply-To is not one Message-ID")
  }
  const listed = (single(content, "references") ?? "").split(/\s+/).filter((id) => id !== "")
  if (listed.some((id) => !isMessageId(id))) {
    throw new Error("the draft's References has something that is not a Message-ID")
  }
  const self = selfReferenceOf(content, rules)
  const references = listed.filter((id) => id !== self)
  return {
    ...(inReplyTo === undefined ? {} : { inReplyTo }),
    ...(references.length === 0 ? {} : { references }),
  }
}

function attachmentsOf(content: DraftContent): AttachmentFact[] {
  const facts = content.attachments.map((part, index): AttachmentFact => {
    const which = `attachment ${index + 1} of the draft`
    if (part.disposition?.toLowerCase() === "inline" || part.contentId !== undefined) {
      throw new Error(
        `${which} is an inline part (for example a picture in the text), which cannot be sent this way`,
      )
    }
    if (part.filename === undefined || part.filename === "") {
      throw new Error(`${which} has no file name`)
    }
    if (!isMediaType(part.mimeType)) throw new Error(`"${part.mimeType}" is not a media type`)
    return {
      source: { kind: "draft", index },
      filename: part.filename,
      mimeType: part.mimeType,
      size: part.data.byteLength,
      sha256: sha256Of(part.data),
    }
  })
  withinAttachmentLimit(facts)
  return facts
}

export function draftOutgoing(content: DraftContent, rules: DraftRules): Outgoing {
  if (fieldsNamed(content, "reply-to").length > 0) {
    throw new Error("the draft has a Reply-To header, which cannot be sent this way")
  }
  const body = textOf(content)
  const attachments = attachmentsOf(content)
  return requireRecipients({
    from: fromOf(content, rules),
    to: recipientsOf(content, rules, "to"),
    cc: recipientsOf(content, rules, "cc"),
    bcc: recipientsOf(content, rules, "bcc"),
    subject: subjectOf(rules.decodeWords(single(content, "subject") ?? "")),
    body,
    ...replyHeadersOf(content, rules),
    ...(content.threadId === undefined ? {} : { threadId: content.threadId }),
    attachments,
  })
}

interface PartialSnapshot {
  readonly draft?: Partial<DraftSnapshot["draft"]>
  readonly message?: Partial<Outgoing>
}

export function draftSnapshotOf(snapshot: ConnectorJson | undefined): DraftSnapshot {
  const value: unknown = snapshot === undefined ? undefined : JSON.parse(JSON.stringify(snapshot))
  const facts = value as PartialSnapshot | undefined
  const message = facts?.message
  if (
    typeof facts?.draft?.id !== "string" ||
    typeof facts.draft.revision !== "string" ||
    typeof message?.from?.address !== "string" ||
    !Array.isArray(message.to) ||
    !Array.isArray(message.cc) ||
    !Array.isArray(message.bcc) ||
    !Array.isArray(message.attachments) ||
    typeof message.subject !== "string" ||
    typeof message.body !== "string"
  ) {
    throw new Error("the action has no snapshot of its draft")
  }
  return facts as DraftSnapshot
}

const COMPARED = [
  ["from", "from"],
  ["to", "to"],
  ["cc", "cc"],
  ["bcc", "bcc"],
  ["subject", "subject"],
  ["body", "body"],
  ["in-reply-to", "inReplyTo"],
  ["references", "references"],
  ["thread", "threadId"],
] as const

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

export function draftChanges(shown: DraftSnapshot, now: DraftSnapshot): string[] {
  const changes = shown.draft.revision === now.draft.revision ? [] : ["revision"]
  for (const [label, key] of COMPARED) {
    if (!same(shown.message[key], now.message[key])) changes.push(label)
  }
  const before = shown.message.attachments
  const after = now.message.attachments
  if (before.length !== after.length) return [...changes, "attachments"]
  before.forEach((fact, index) => {
    if (!same(fact, after[index])) changes.push(`attachment ${index + 1}`)
  })
  return changes
}

const missing = (id: string) =>
  `draft ${id} is not in the drafts any more: it was sent, deleted or replaced`

function problemOf(
  id: string,
  shown: DraftSnapshot | undefined,
  now: DraftSnapshot,
): string | undefined {
  if (shown === undefined) return undefined
  const changes = draftChanges(shown, now)
  return changes.length === 0
    ? undefined
    : `draft ${id} is not the one shown for approval any more (${changes.join(", ")} differ)`
}

export function draftRecheck(
  id: string,
  shown: DraftSnapshot,
  now: DraftSnapshot | undefined,
): BotConnectorRecheck {
  const problem = now === undefined ? missing(id) : problemOf(id, shown, now)
  return problem === undefined ? { proceed: true } : { proceed: false, reason: problem }
}

export function approvedDraft(
  id: string,
  shown: DraftSnapshot | undefined,
  now: DraftSnapshot | undefined,
): DraftSnapshot {
  if (now === undefined) throw new Error(`${missing(id)}, so nothing was sent`)
  const problem = problemOf(id, shown, now)
  if (problem !== undefined) throw new Error(`${problem}, so nothing was sent`)
  return shown ?? now
}
