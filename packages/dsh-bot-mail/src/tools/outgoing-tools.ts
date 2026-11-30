import type {
  BotConnectorResult,
  BotConnectorRun,
  BotConnectorToolDefinition,
} from "@1outres/dsh-bot-core"
import { json, oneLine } from "../kit/text"
import { accountEmail, toolsFor } from "../kit/tools"
import { factsOf, type LoadedAttachment, readFiles } from "../model/attachments"
import {
  composeForward,
  composeReply,
  composeSend,
  type OriginalFacts,
  type Outgoing,
  originalChanges,
} from "../model/outgoing"
import { previewOf } from "../model/preview"
import { type MailSnapshot, originalOf, snapshotOf } from "../model/snapshot"

export const OUTGOING_ASK_TTL_MS = 7 * 24 * 60 * 60_000

export interface OutgoingBackend<A, H> {
  readonly serviceId: string
  readonly replyDescription: string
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

export const draftParameters = (replyDescription: string) =>
  ({
    to: { type: "array", items: { type: "string" }, description: "Recipients." },
    cc: { type: "array", items: { type: "string" } },
    bcc: { type: "array", items: { type: "string" } },
    subject: { type: "string", required: true },
    body: { type: "string", required: true },
    reply_to_message_id: { type: "string", description: replyDescription },
  }) as const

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
      parameters: {
        to: { ...strings("Recipients: 'name <address>' or 'address'."), required: true },
        cc: strings("Cc recipients."),
        bcc: strings("Bcc recipients."),
        subject: { type: "string", required: true },
        body: { type: "string", required: true, description: "The whole text of the message." },
        attachments: strings(
          "Paths of files in your environment to attach (relative to your workspace).",
        ),
      },
      permission: "ask",
      ask: { ttlMs: OUTGOING_ASK_TTL_MS },
      async snapshot(args, run) {
        const loaded = await readFiles(run.environment, args.attachments ?? [])
        const snapshot: MailSnapshot = { from: accountEmail(run), attachments: factsOf(loaded) }
        composeSend(args, snapshot.from, snapshot.attachments)
        return json(snapshot)
      },
      preview(args, snapshot) {
        const facts = snapshotOf(snapshot)
        return previewOf("Send this email?", composeSend(args, facts.from, facts.attachments))
      },
      async execute(args, run) {
        const facts =
          run.trigger.kind === "approval"
            ? snapshotOf(run.trigger.snapshot)
            : {
                from: accountEmail(run),
                attachments: factsOf(await readFiles(run.environment, args.attachments ?? [])),
              }
        return backend.deliver(run, composeSend(args, facts.from, facts.attachments))
      },
    }),
    tool({
      name: "reply",
      description: backend.replyDescription,
      parameters: {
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
      },
      permission: "ask",
      ask: { ttlMs: OUTGOING_ASK_TTL_MS },
      maxResultChars: 256_000,
      async snapshot(args, run) {
        const original = await backend.original(run, args.message_id, args.quote)
        const loaded = await readFiles(run.environment, args.attachments ?? [])
        const snapshot: MailSnapshot = {
          from: accountEmail(run),
          original,
          attachments: factsOf(loaded),
        }
        composeReply(args, snapshot.from, original, snapshot.attachments)
        return json(snapshot)
      },
      preview(args, snapshot) {
        const facts = snapshotOf(snapshot)
        const original = originalOf(facts)
        return previewOf(
          "Send this reply?",
          composeReply(args, facts.from, original, facts.attachments),
          [
            {
              label: "Original",
              value: `${oneLine(original.from)} · ${oneLine(original.subject)} · ${original.date}`,
            },
          ],
        )
      },
      recheck: (args, run) => sameOriginal(run, args.message_id),
      async execute(args, run) {
        if (run.trigger.kind === "approval") {
          const facts = snapshotOf(run.trigger.snapshot)
          return backend.deliver(
            run,
            composeReply(args, facts.from, originalOf(facts), facts.attachments),
          )
        }
        const original = await backend.original(run, args.message_id, args.quote)
        const loaded = await readFiles(run.environment, args.attachments ?? [])
        return backend.deliver(
          run,
          composeReply(args, accountEmail(run), original, factsOf(loaded)),
        )
      },
    }),
    tool({
      name: "forward",
      description:
        "Forward a message with its text (and, with include_attachments, its attachments) below an optional comment. The preview shows exactly what is sent.",
      parameters: {
        message_id: { type: "string", required: true },
        to: { ...strings("Recipients."), required: true },
        cc: strings("Cc recipients."),
        bcc: strings("Bcc recipients."),
        comment: { type: "string", description: "Your text above the forwarded message." },
        include_attachments: { type: "boolean", required: true },
      },
      permission: "ask",
      ask: { ttlMs: OUTGOING_ASK_TTL_MS },
      maxResultChars: 256_000,
      async snapshot(args, run) {
        const forwarded = await forwardFacts(run, args.message_id, args.include_attachments)
        const snapshot: MailSnapshot = { from: accountEmail(run), ...forwarded }
        composeForward(args, snapshot.from, forwarded.original, snapshot.attachments)
        return json(snapshot)
      },
      preview(args, snapshot) {
        const facts = snapshotOf(snapshot)
        return previewOf(
          "Forward this email?",
          composeForward(args, facts.from, originalOf(facts), facts.attachments),
        )
      },
      recheck: (args, run) => sameOriginal(run, args.message_id),
      async execute(args, run) {
        const facts: MailSnapshot =
          run.trigger.kind === "approval"
            ? snapshotOf(run.trigger.snapshot)
            : {
                from: accountEmail(run),
                ...(await forwardFacts(run, args.message_id, args.include_attachments)),
              }
        return backend.deliver(
          run,
          composeForward(args, facts.from, originalOf(facts), facts.attachments),
          args.message_id,
        )
      },
    }),
  ]
}
