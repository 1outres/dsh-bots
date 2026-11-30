import type { Mailbox } from "./addresses"

export interface HeaderField {
  readonly name: string
  readonly value: string
}

export interface ReadAttachment {
  readonly index: number
  readonly filename: string
  readonly mimeType: string
  readonly size: number
}

export interface ReadMessage {
  readonly fields: readonly HeaderField[]
  readonly fromMailboxes?: readonly Mailbox[]
  readonly from?: string
  readonly to?: string
  readonly cc?: string
  readonly bcc?: string
  readonly replyTo?: string
  readonly subject?: string
  readonly date?: string
  readonly messageId?: string
  readonly inReplyTo?: string
  readonly references?: string
  readonly text: string
  readonly attachments: readonly ReadAttachment[]
}

export function fieldsNamed(message: Pick<ReadMessage, "fields">, name: string): string[] {
  const key = name.toLowerCase()
  return message.fields.filter((field) => field.name === key).map((field) => field.value)
}
