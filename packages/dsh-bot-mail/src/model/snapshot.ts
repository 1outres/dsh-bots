import type { ConnectorJson, ConnectorPreviewField } from "@1outres/dsh-bot-core"
import { oneLine } from "../kit/text"
import type { AttachmentFact, OriginalFacts } from "./outgoing"

export interface MailSnapshot {
  readonly from: string
  readonly own: readonly string[]
  readonly original?: OriginalFacts
  readonly attachments: readonly AttachmentFact[]
}

export function snapshotOf(snapshot: ConnectorJson | undefined): MailSnapshot {
  const value: unknown = snapshot === undefined ? undefined : JSON.parse(JSON.stringify(snapshot))
  const facts = value as Partial<MailSnapshot> | undefined
  if (
    typeof facts?.from !== "string" ||
    !Array.isArray(facts.own) ||
    facts.own.some((address) => typeof address !== "string") ||
    !Array.isArray(facts.attachments)
  ) {
    throw new Error("the action has no snapshot of its message")
  }
  return facts as MailSnapshot
}

export function originalOf(snapshot: MailSnapshot): OriginalFacts {
  if (snapshot.original === undefined) throw new Error("the snapshot has no original message")
  return snapshot.original
}

export interface MessageFacts {
  readonly from?: string
  readonly subject?: string
  readonly date?: string
}

export function messageFactFields(
  messageId: string,
  snapshot: ConnectorJson | undefined,
): ConnectorPreviewField[] {
  const facts = (snapshot ?? {}) as MessageFacts
  return [
    { label: "Message", value: messageId },
    { label: "From", value: oneLine(facts.from ?? "") },
    { label: "Subject", value: oneLine(facts.subject ?? "") },
    { label: "Date", value: facts.date ?? "" },
  ]
}
