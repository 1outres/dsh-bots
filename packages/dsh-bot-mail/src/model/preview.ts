import type { ConnectorPreview, ConnectorPreviewField } from "@1outres/dsh-bot-core"
import { type Mailbox, showMailbox } from "./addresses"
import type { Outgoing } from "./outgoing"

const list = (mailboxes: readonly Mailbox[]) => mailboxes.map(showMailbox).join(", ")

export function sizeLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MiB`
}

export function previewOf(
  title: string,
  message: Outgoing,
  extra: readonly ConnectorPreviewField[] = [],
): ConnectorPreview {
  const fields: ConnectorPreviewField[] = [
    { label: "From", value: showMailbox(message.from) },
    { label: "To", value: list(message.to) || "(none)" },
    ...(message.cc.length === 0 ? [] : [{ label: "Cc", value: list(message.cc) }]),
    ...(message.bcc.length === 0 ? [] : [{ label: "Bcc", value: list(message.bcc) }]),
    { label: "Subject", value: message.subject === "" ? "(no subject)" : message.subject },
    ...(message.inReplyTo === undefined
      ? []
      : [{ label: "In reply to", value: message.inReplyTo }]),
    ...message.attachments.map((attachment, index) => ({
      label: `Attachment ${index + 1}`,
      value: `${attachment.filename} (${attachment.mimeType}, ${sizeLabel(attachment.size)}, sha256 ${attachment.sha256})`,
    })),
    ...extra,
  ]
  return { title, fields, body: message.body }
}
