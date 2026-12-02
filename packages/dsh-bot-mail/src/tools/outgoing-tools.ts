import type {
  BotConnectorResult,
  BotConnectorRun,
  BotConnectorToolDefinition,
} from "@1outres/dsh-bot-core"
import { json, oneLine } from "../kit/text"
import { toolsFor } from "../kit/tools"
import { factsOf, type LoadedAttachment, readFiles } from "../model/attachments"
import {
  composeForward,
  composeReply,
  composeSend,
  type ForwardArguments,
  type OriginalFacts,
  type Outgoing,
  originalChanges,
  type ReplyArguments,
  type SendArguments,
} from "../model/outgoing"
import { previewOf } from "../model/preview"
import type { SenderKind } from "../model/sender"
import { type MailSnapshot, originalOf, snapshotOf } from "../model/snapshot"
import { chosenSender, type OutgoingSender } from "./sender"

export const OUTGOING_ASK_TTL_MS = 7 * 24 * 60 * 60_000

interface SendToolArguments extends SendArguments {
  readonly attachments?: readonly string[]
}

interface ReplyToolArguments extends ReplyArguments {
  readonly message_id: string
  readonly attachments?: readonly string[]
}

interface ForwardToolArguments extends ForwardArguments {
  readonly message_id: string
  readonly include_attachments: boolean
}

export interface OutgoingBackend<A, H> {
  readonly serviceId: string
  readonly replyDescription: string
  readonly sender: OutgoingSender<A, H>
  original(run: BotConnectorRun<A, H>, messageId: string, withText: boolean): Promise<OriginalFacts>
  forwarded(run: BotConnectorRun<A, H>, messageId: string): Promise<LoadedAttachment[]>
  deliver(
    run: BotConnectorRun<A, H>,
    message: Outgoing,
    forwardedFrom?: string,
  ): Promise<BotConnectorResult>
}

const strings = (description: string) =>
  ({ type: "array", items: { type: "string" }, description }) as const

const MAIN_DEFAULT = "The sender address. Default: the main address."

const ORIGINAL_DEFAULT =
  "The sender address. Default: the address the message was sent to (To or Cc) when there is exactly one, or the main address."

const DRAFT_DEFAULT =
  "The sender address. Default: the main address, or for a reply the address the message was sent to (To or Cc) when there is exactly one."

const withFrom = <P extends Readonly<Record<string, unknown>>>(
  sender: SenderKind,
  serviceId: string,
  defaultText: string,
  parameters: P,
) =>
  sender === "choose"
    ? {
        ...parameters,
        from: {
          type: "string",
          description: `${defaultText} One of ${serviceId}_list_addresses.`,
        } as const,
      }
    : parameters

const DRAFT_BASE = {
  to: { type: "array", items: { type: "string" }, description: "Recipients." },
  cc: { type: "array", items: { type: "string" } },
  bcc: { type: "array", items: { type: "string" } },
  subject: { type: "string", required: true },
  body: { type: "string", required: true },
} as const

export const draftParameters = (
  sender: { readonly kind: SenderKind },
  serviceId: string,
  replyDescription: string,
) =>
  withFrom(sender.kind, serviceId, DRAFT_DEFAULT, {
    ...DRAFT_BASE,
    reply_to_message_id: { type: "string", description: replyDescription },
  } as const)

const SEND_BASE = {
  to: { ...strings("Recipients: 'name <address>' or 'address'."), required: true },
  cc: strings("Cc recipients."),
  bcc: strings("Bcc recipients."),
  subject: { type: "string", required: true },
  body: { type: "string", required: true, description: "The whole text of the message." },
  attachments: strings(
    "Paths of files in your environment to attach (relative to your workspace).",
  ),
} as const

const REPLY_BASE = {
  message_id: { type: "string", required: true, description: "The message replied to." },
  body: { type: "string", required: true },
  reply_all: {
    type: "boolean",
    required: true,
    description: "Also to everyone the message went to.",
  },
  quote: {
    type: "boolean",
    required: true,
    description: "Quote the message below the reply.",
  },
  cc: strings("Further Cc recipients."),
  attachments: strings("Paths of files in your environment to attach."),
} as const

const FORWARD_BASE = {
  message_id: { type: "string", required: true },
  to: { ...strings("Recipients."), required: true },
  cc: strings("Cc recipients."),
  bcc: strings("Bcc recipients."),
  comment: { type: "string", description: "Your text above the forwarded message." },
  include_attachments: { type: "boolean", required: true },
} as const

export function outgoingTools<A, H>(
  backend: OutgoingBackend<A, H>,
): BotConnectorToolDefinition<A, H>[] {
  const { tool } = toolsFor<A, H>()

  const forwardFacts = async (
    run: BotConnectorRun<A, H>,
    messageId: string,
    withFiles: boolean,
  ) => ({
    original: await backend.original(run, messageId, true),
    attachments: factsOf(withFiles ? await backend.forwarded(run, messageId) : []),
  })

  const sameOriginal = async (run: BotConnectorRun<A, H>, messageId: string) => {
    const shown = snapshotOf(run.trigger.kind === "approval" ? run.trigger.snapshot : undefined)
    if (shown.original === undefined) {
      return { proceed: false as const, reason: "the snapshot has no original message" }
    }
    const changed = originalChanges(shown.original, await backend.original(run, messageId, false))
    return changed.length === 0
      ? { proceed: true as const }
      : {
          proceed: false as const,
          reason: `the original message is not the one shown for approval any more (${changed.join(", ")} differ)`,
        }
  }

  return [
    tool({
      name: "send",
      description: `Send a new plain-text email from the account. Everything sent is in the arguments: no signature or anything else is added. Attachments are files of your environment. To send a saved draft, use ${backend.serviceId}_send_draft instead of sending a copy.`,
      parameters: withFrom(backend.sender.kind, backend.serviceId, MAIN_DEFAULT, SEND_BASE),
      permission: "ask",
      ask: { ttlMs: OUTGOING_ASK_TTL_MS },
      async snapshot(args: SendToolArguments, run) {
        const loaded = await readFiles(run.environment, args.attachments ?? [])
        const chosen = chosenSender(backend.sender, run, args.from)
        const snapshot: MailSnapshot = {
          from: chosen.from,
          own: chosen.addresses.own,
          attachments: factsOf(loaded),
        }
        composeSend(args, snapshot.from, snapshot.attachments)
        return json(snapshot)
      },
      preview(args: SendToolArguments, snapshot) {
        const facts = snapshotOf(snapshot)
        return previewOf("Send this email?", composeSend(args, facts.from, facts.attachments))
      },
      async execute(args: SendToolArguments, run) {
        if (run.trigger.kind === "approval") {
          const facts = snapshotOf(run.trigger.snapshot)
          return backend.deliver(run, composeSend(args, facts.from, facts.attachments))
        }
        const chosen = chosenSender(backend.sender, run, args.from)
        const loaded = await readFiles(run.environment, args.attachments ?? [])
        return backend.deliver(run, composeSend(args, chosen.from, factsOf(loaded)))
      },
    }),
    tool({
      name: "reply",
      description: backend.replyDescription,
      parameters: withFrom(backend.sender.kind, backend.serviceId, ORIGINAL_DEFAULT, REPLY_BASE),
      permission: "ask",
      ask: { ttlMs: OUTGOING_ASK_TTL_MS },
      maxResultChars: 256_000,
      async snapshot(args: ReplyToolArguments, run) {
        const original = await backend.original(run, args.message_id, args.quote)
        const loaded = await readFiles(run.environment, args.attachments ?? [])
        const chosen = chosenSender(backend.sender, run, args.from, original)
        const snapshot: MailSnapshot = {
          from: chosen.from,
          own: chosen.addresses.own,
          original,
          attachments: factsOf(loaded),
        }
        composeReply(args, snapshot.from, snapshot.own, original, snapshot.attachments)
        return json(snapshot)
      },
      preview(args: ReplyToolArguments, snapshot) {
        const facts = snapshotOf(snapshot)
        const original = originalOf(facts)
        return previewOf(
          "Send this reply?",
          composeReply(args, facts.from, facts.own, original, facts.attachments),
          [
            {
              label: "Original",
              value: `${oneLine(original.from)} · ${oneLine(original.subject)} · ${original.date}`,
            },
          ],
        )
      },
      recheck: (args: ReplyToolArguments, run) => sameOriginal(run, args.message_id),
      async execute(args: ReplyToolArguments, run) {
        if (run.trigger.kind === "approval") {
          const facts = snapshotOf(run.trigger.snapshot)
          return backend.deliver(
            run,
            composeReply(args, facts.from, facts.own, originalOf(facts), facts.attachments),
          )
        }
        const original = await backend.original(run, args.message_id, args.quote)
        const loaded = await readFiles(run.environment, args.attachments ?? [])
        const chosen = chosenSender(backend.sender, run, args.from, original)
        return backend.deliver(
          run,
          composeReply(args, chosen.from, chosen.addresses.own, original, factsOf(loaded)),
        )
      },
    }),
    tool({
      name: "forward",
      description:
        "Forward a message with its text (and, with include_attachments, its attachments) below an optional comment. The preview shows exactly what is sent.",
      parameters: withFrom(backend.sender.kind, backend.serviceId, ORIGINAL_DEFAULT, FORWARD_BASE),
      permission: "ask",
      ask: { ttlMs: OUTGOING_ASK_TTL_MS },
      maxResultChars: 256_000,
      async snapshot(args: ForwardToolArguments, run) {
        const forwarded = await forwardFacts(run, args.message_id, args.include_attachments)
        const chosen = chosenSender(backend.sender, run, args.from, forwarded.original)
        const snapshot: MailSnapshot = {
          from: chosen.from,
          own: chosen.addresses.own,
          ...forwarded,
        }
        composeForward(args, snapshot.from, forwarded.original, snapshot.attachments)
        return json(snapshot)
      },
      preview(args: ForwardToolArguments, snapshot) {
        const facts = snapshotOf(snapshot)
        return previewOf(
          "Forward this email?",
          composeForward(args, facts.from, originalOf(facts), facts.attachments),
        )
      },
      recheck: (args: ForwardToolArguments, run) => sameOriginal(run, args.message_id),
      async execute(args: ForwardToolArguments, run) {
        if (run.trigger.kind === "approval") {
          const facts = snapshotOf(run.trigger.snapshot)
          return backend.deliver(
            run,
            composeForward(args, facts.from, originalOf(facts), facts.attachments),
            args.message_id,
          )
        }
        const forwarded = await forwardFacts(run, args.message_id, args.include_attachments)
        const chosen = chosenSender(backend.sender, run, args.from, forwarded.original)
        return backend.deliver(
          run,
          composeForward(args, chosen.from, forwarded.original, forwarded.attachments),
          args.message_id,
        )
      },
    }),
  ]
}
