import type { BotConnectorResult } from "@1outres/dsh-bot-core"
import type { MailAccount } from "../access/mailbox"
import { withImap } from "../imap/session"
import { json } from "../kit/text"
import { buildMime, type ClientStamp, type MimeAttachment, mimeMessageOf } from "../mime/build"
import { domainOf } from "../model/addresses"
import { loadApproved, MAX_ATTACHMENT_BYTES } from "../model/attachments"
import type { Outgoing } from "../model/outgoing"
import { isOwn } from "../senders/sender"
import { submit } from "../smtp/submit"
import { accountOf, explained, type MailRun, type MailToolsOptions } from "./context"
import type { MessageRef } from "./ids"
import { readContent } from "./reading"

function envelopeOf(message: Outgoing): string[] {
  const seen = new Set<string>()
  const recipients: string[] = []
  for (const mailbox of [...message.to, ...message.cc, ...message.bcc]) {
    const key = mailbox.address.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    recipients.push(mailbox.address)
  }
  return recipients
}

async function attachmentsOf<H extends MailAccount>(
  run: MailRun<H>,
  message: Outgoing,
  forwardedFrom: MessageRef | undefined,
): Promise<MimeAttachment[]> {
  const needsOriginal = message.attachments.some((fact) => fact.source.kind === "forwarded")
  const original =
    needsOriginal && forwardedFrom !== undefined
      ? await withImap(accountOf(run).mailbox, run.signal, (imap) =>
          readContent(imap, forwardedFrom),
        )
      : undefined
  return loadApproved(message.attachments, async (fact) => {
    if (fact.source.kind === "file") {
      return run.environment.readFile(fact.source.path, { maxBytes: MAX_ATTACHMENT_BYTES })
    }
    if (fact.source.kind === "draft") throw new Error(`${fact.filename} belongs to a draft`)
    if (original === undefined) throw new Error(`${fact.filename} belongs to no forwarded message`)
    const attachment = original.message.attachments[fact.source.index]
    if (attachment?.filename !== fact.filename) {
      throw new Error(
        `${fact.filename} is no longer attachment ${fact.source.index + 1} of the message, so nothing was sent`,
      )
    }
    const data = original.attachmentData[fact.source.index]
    if (data === undefined) throw new Error(`${fact.filename} has no data in the message`)
    return data
  })
}

export type SentCopy =
  | { readonly state: "saved-by-server" | "saved" }
  | { readonly state: "failed"; readonly reason: string }

export interface Delivery {
  readonly messageId: string
  readonly accepted: readonly string[]
  readonly rejected: readonly string[]
  readonly sentCopy: SentCopy
}

async function sentCopy<H extends MailAccount>(
  options: MailToolsOptions,
  run: MailRun<H>,
  mime: string,
): Promise<SentCopy> {
  if (options.folders.sentCopy === "server-saves") return { state: "saved-by-server" }
  try {
    await withImap(accountOf(run).mailbox, run.signal, (imap) =>
      imap.append(options.folders.sent, new TextEncoder().encode(mime), ["\\Seen"]),
    )
    return { state: "saved" }
  } catch (error) {
    return { state: "failed", reason: error instanceof Error ? error.message : String(error) }
  }
}

export function newMessageId(options: MailToolsOptions, from: string): string {
  return `<${options.newId()}@${domainOf(from)}>`
}

export function clientStamp(options: MailToolsOptions, from: string): ClientStamp {
  return { kind: "client", date: options.now(), messageId: newMessageId(options, from) }
}

export async function submitOutgoing<H extends MailAccount>(
  options: MailToolsOptions,
  run: MailRun<H>,
  message: Outgoing,
  attachments: readonly MimeAttachment[],
): Promise<Delivery> {
  const account = accountOf(run)
  if (!isOwn(message.from.address, account.addresses)) {
    throw new Error(
      `${message.from.address} is not an address of this account, so nothing was sent`,
    )
  }
  const content = mimeMessageOf(message, attachments)
  const stamp = clientStamp(options, message.from.address)
  const raw = new TextEncoder().encode(buildMime(content, { bcc: "envelope", stamp }))
  options.sent.remember(stamp.messageId)
  const submitted = await explained(options, () =>
    submit(
      account.mailbox,
      { from: message.from.address, recipients: envelopeOf(message), raw },
      run.signal,
    ),
  )
  return {
    messageId: stamp.messageId,
    accepted: submitted.accepted,
    rejected: submitted.rejected,
    sentCopy: await sentCopy(options, run, buildMime(content, { bcc: "header", stamp })),
  }
}

export function deliveryText(options: MailToolsOptions, delivery: Delivery): string {
  const refused =
    delivery.rejected.length === 0 ? "" : ` The server refused ${delivery.rejected.join(", ")}.`
  const copy = delivery.sentCopy
  const lost =
    copy.state === "failed"
      ? ` Note: the copy in ${options.folders.sent} could not be saved, but the message was sent, so do not send it again (${copy.reason}).`
      : ""
  return `Sent message ${delivery.messageId} to ${delivery.accepted.length} recipient(s).${refused}${lost}`
}

export function deliveryData(delivery: Delivery) {
  return {
    messageId: delivery.messageId,
    accepted: delivery.accepted,
    rejected: delivery.rejected,
    sentCopy: delivery.sentCopy.state,
  }
}

export async function deliver<H extends MailAccount>(
  options: MailToolsOptions,
  run: MailRun<H>,
  message: Outgoing,
  forwardedFrom?: MessageRef,
): Promise<BotConnectorResult> {
  const attachments = await attachmentsOf(run, message, forwardedFrom)
  const delivery = await submitOutgoing(options, run, message, attachments)
  return { text: deliveryText(options, delivery), data: json(deliveryData(delivery)) }
}
