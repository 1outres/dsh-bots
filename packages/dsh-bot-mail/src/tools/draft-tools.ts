import type { BotConnectorToolDefinition } from "@1outres/dsh-bot-core"
import type { MailAccount } from "../access/mailbox"
import type { ImapSession } from "../imap/contract"
import { bounded, json, oneLine, untrusted } from "../kit/text"
import { toolsFor } from "../kit/tools"
import { buildMime, mimeMessageOf } from "../mime/build"
import { decodeHeaderWords, parseDraft } from "../mime/parse"
import { loadApproved } from "../model/attachments"
import {
  approvedDraft,
  type DraftContent,
  type DraftRules,
  type DraftSnapshot,
  draftOutgoing,
} from "../model/draft"
import { type AttachmentFact, composeDraft, type DraftArguments } from "../model/outgoing"
import { type MailRun, type MailToolsOptions, requireVisible, withMailbox } from "./context"
import { clientStamp, deliveryData, deliveryText, submitOutgoing } from "./deliver"
import { formatMessageId, type MessageRef, openRef, parseMessageId } from "./ids"
import { newestUids } from "./order"
import { draftParameters as draftParametersOf } from "./outgoing-tools"
import {
  MAX_MESSAGE_BYTES,
  messageText,
  originalOfItem,
  readContent,
  readItem,
  readItems,
  summaryOf,
} from "./reading"
import { draftSendingTool } from "./send-draft-tool"
import { chosenSender, type OutgoingSender, senderAddresses } from "./sender"

interface ReadDraft {
  readonly snapshot: DraftSnapshot
  readonly content: DraftContent
}

type Removal =
  | { readonly state: "removed" | "gone" }
  | { readonly state: "left"; readonly reason: string }

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

const DRAFT_FLAGS = ["\\Draft", "\\Seen"] as const

export function draftTools<H extends MailAccount>(
  options: MailToolsOptions,
  sender: OutgoingSender<undefined, H>,
): BotConnectorToolDefinition<undefined, H>[] {
  const { tool } = toolsFor<undefined, H>()
  const { service, folders } = options
  const parameters = draftParametersOf(
    sender,
    service.id,
    "Make it a reply to this message (recipients default to its sender).",
  )

  const draftRef = (id: string): MessageRef => {
    const ref = parseMessageId(id)
    if (ref.folder !== folders.drafts) throw new Error(`${id} is not a draft`)
    return ref
  }

  const originalFor = async (imap: ImapSession, run: MailRun<H>, args: DraftArguments) => {
    if (args.reply_to_message_id === undefined) return undefined
    const item = await readItem(imap, parseMessageId(args.reply_to_message_id))
    requireVisible(options, run, item)
    return originalOfItem(item, false)
  }

  const save = async (imap: ImapSession, run: MailRun<H>, args: DraftArguments) => {
    const original = await originalFor(imap, run, args)
    const chosen = chosenSender(sender, run, args.from, original)
    const message = composeDraft(args, chosen.from, chosen.addresses.own, original)
    const raw = buildMime(mimeMessageOf(message, []), {
      bcc: "header",
      stamp: clientStamp(options, message.from.address),
    })
    const appended = await imap.append(folders.drafts, new TextEncoder().encode(raw), DRAFT_FLAGS)
    if (appended.uid === undefined || appended.uidValidity === undefined) {
      throw new Error("the mail server did not tell the id of the new draft")
    }
    return formatMessageId({
      folder: folders.drafts,
      uidValidity: appended.uidValidity,
      uid: appended.uid,
    })
  }

  const rulesOf = (run: MailRun<H>): DraftRules => ({
    own: senderAddresses(sender, run).own,
    decodeWords: decodeHeaderWords,
    selfReference:
      folders.selfReference.kind === "none"
        ? { kind: "none" }
        : {
            kind: "stable-id",
            header: folders.stableIdHeader,
            domain: folders.selfReference.domain,
          },
  })

  const notSent = (id: string) => {
    if (options.sentDrafts.has(id)) {
      throw new Error(`draft ${id} was already sent; delete it with ${service.id}_delete_draft`)
    }
  }

  const deletesOne = (imap: ImapSession) => {
    if (!imap.canDeleteOne()) {
      throw new Error(
        "the mail server has no UIDPLUS, so it cannot delete the draft after sending it; the draft was not sent",
      )
    }
  }

  const readDraft = async (
    imap: ImapSession,
    run: MailRun<H>,
    ref: MessageRef,
    mode: "read" | "write",
  ): Promise<ReadDraft | undefined> => {
    await openRef(imap, ref, mode)
    const fetched = await imap.source(ref.uid, MAX_MESSAGE_BYTES)
    if (fetched === undefined) return undefined
    const content = await parseDraft(fetched.raw)
    return {
      content,
      snapshot: {
        draft: { id: formatMessageId(ref), revision: `${ref.uidValidity}:${ref.uid}` },
        message: draftOutgoing(content, rulesOf(run)),
      },
    }
  }

  const partOf = (read: ReadDraft | undefined, fact: AttachmentFact): Uint8Array => {
    const part =
      fact.source.kind === "draft" ? read?.content.attachments[fact.source.index] : undefined
    if (part === undefined) throw new Error(`${fact.filename} is not a part of the draft`)
    return part.data
  }

  const removeDraft = async (imap: ImapSession, ref: MessageRef): Promise<Removal> => {
    try {
      const left = await imap.search({ uids: { from: ref.uid, to: ref.uid } })
      if (!left.includes(ref.uid)) return { state: "gone" }
      await imap.expunge([ref.uid])
      return { state: "removed" }
    } catch (error) {
      return { state: "left", reason: messageOf(error) }
    }
  }

  const removalText = (id: string, removal: Removal) => {
    switch (removal.state) {
      case "removed":
        return ` Deleted draft ${id} from ${folders.drafts}.`
      case "gone":
        return ` Draft ${id} was already gone from ${folders.drafts}.`
      case "left":
        return ` Note: draft ${id} could not be removed from ${folders.drafts} (${removal.reason}), but the message was sent, so do not send the draft again.`
    }
  }

  const sendDraft = draftSendingTool<undefined, H>({
    removal: `The draft is deleted from ${folders.drafts}.`,
    find: (run, id) => {
      const ref = draftRef(id)
      notSent(id)
      return withMailbox(options, run, async (imap) => {
        deletesOne(imap)
        return (await readDraft(imap, run, ref, "read"))?.snapshot
      })
    },
    send: (run, id, shown) => {
      const ref = draftRef(id)
      notSent(id)
      return withMailbox(options, run, async (imap) => {
        deletesOne(imap)
        const read = await readDraft(imap, run, ref, "write")
        const { message } = approvedDraft(id, shown, read?.snapshot)
        const attachments = await loadApproved(message.attachments, async (fact) =>
          partOf(read, fact),
        )
        const delivery = await submitOutgoing(options, run, message, attachments)
        options.sentDrafts.remember(id)
        const removal = await removeDraft(imap, ref)
        return {
          text: `${deliveryText(options, delivery)}${removalText(id, removal)}`,
          data: json({ ...deliveryData(delivery), draft: { id, ...removal } }),
        }
      })
    },
  })

  return [
    tool({
      name: "list_drafts",
      description: "List drafts, newest first.",
      parameters: { max_results: { type: "integer", description: "1 to 50; default 20." } },
      permission: "allow",
      preview: () => ({ title: "List the drafts?", fields: [] }),
      execute: (args, run) =>
        withMailbox(options, run, async (imap) => {
          const max = bounded(args.max_results, 1, 50, 20, "max_results")
          const folder = await imap.open(folders.drafts, "read")
          const chosen = (await newestUids(imap, await imap.search({}))).slice(0, max)
          const order = new Map(chosen.map((each, index) => [each.uid, index]))
          const drafts = (
            await readItems(
              imap,
              folder,
              chosen.map((each) => each.uid),
            )
          ).sort((a, b) => (order.get(a.ref.uid) ?? 0) - (order.get(b.ref.uid) ?? 0))
          return {
            text:
              drafts.length === 0
                ? "No drafts."
                : untrusted(
                    "drafts",
                    drafts
                      .map(
                        (draft) =>
                          `- ${draft.id}: ${oneLine(draft.message.subject ?? "")} → ${oneLine(draft.message.to ?? "")}`,
                      )
                      .join("\n"),
                  ),
            data: json({ drafts: drafts.map(summaryOf) }),
          }
        }),
    }),
    tool({
      name: "get_draft",
      description: "Read a draft.",
      parameters: { draft_id: { type: "string", required: true } },
      permission: "allow",
      preview: (args) => ({
        title: "Read this draft?",
        fields: [{ label: "Draft", value: args.draft_id }],
      }),
      execute: (args, run) =>
        withMailbox(options, run, async (imap) => {
          const draft = await readContent(imap, draftRef(args.draft_id))
          return { text: messageText(draft, service), data: json(summaryOf(draft)) }
        }),
    }),
    tool({
      name: "create_draft",
      description: `Save a draft (plain text). It is not sent: the user sends it from ${service.name}, or you send it with ${service.id}_send_draft (asks first; the draft is removed after sending).`,
      parameters,
      permission: "allow",
      preview: (args) => ({
        title: "Save this draft?",
        fields: [{ label: "Subject", value: args.subject }],
        body: args.body,
      }),
      execute: (args, run) =>
        withMailbox(options, run, async (imap) => {
          const id = await save(imap, run, args)
          return { text: `Saved draft ${id}.`, data: { id } }
        }),
    }),
    tool({
      name: "update_draft",
      description:
        "Replace a draft's content (plain text). It is not sent. The draft gets a new id.",
      parameters: { draft_id: { type: "string", required: true }, ...parameters },
      permission: "allow",
      preview: (args) => ({
        title: "Replace this draft?",
        fields: [{ label: "Draft", value: args.draft_id }],
        body: args.body,
      }),
      execute: (args, run) =>
        withMailbox(options, run, async (imap) => {
          const old = draftRef(args.draft_id)
          await readItem(imap, old)
          const id = await save(imap, run, args)
          await openRef(imap, old, "write")
          await imap.expunge([old.uid])
          return {
            text: `Replaced draft ${args.draft_id} with ${id}.`,
            data: { id, replaced: args.draft_id },
          }
        }),
    }),
    tool({
      name: "delete_draft",
      description: "Delete a draft for good.",
      parameters: { draft_id: { type: "string", required: true } },
      permission: "ask",
      snapshot: (args, run) =>
        withMailbox(options, run, async (imap) => {
          const draft = await readContent(imap, draftRef(args.draft_id))
          return {
            to: draft.message.to ?? "",
            subject: draft.message.subject ?? "",
            text: draft.message.text.slice(0, 2_000),
          }
        }),
      preview: (args, snapshot) => {
        const facts = (snapshot ?? {}) as { to?: string; subject?: string; text?: string }
        return {
          title: "Delete this draft for good?",
          fields: [
            { label: "Draft", value: args.draft_id },
            { label: "To", value: oneLine(facts.to ?? "") },
            { label: "Subject", value: oneLine(facts.subject ?? "") },
          ],
          body: facts.text ?? "",
        }
      },
      execute: (args, run) =>
        withMailbox(options, run, async (imap) => {
          const ref = draftRef(args.draft_id)
          await openRef(imap, ref, "write")
          await imap.expunge([ref.uid])
          return { text: `Deleted draft ${args.draft_id}.`, data: { id: args.draft_id } }
        }),
    }),
    sendDraft,
  ]
}
