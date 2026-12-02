import type { BotConnectorToolDefinition, ConnectorJson } from "@1outres/dsh-bot-core"
import type { MailAccount } from "../access/mailbox"
import { json } from "../kit/text"
import { toolsFor } from "../kit/tools"
import { messageFactFields } from "../model/snapshot"
import { type MailRun, type MailToolsOptions, requireVisible, withMailbox } from "./context"
import { deliver } from "./deliver"
import { openRef, parseMessageId } from "./ids"
import { outgoingTools } from "./outgoing-tools"
import { forwardedOf, originalOfItem, readContent, readItem } from "./reading"
import { type OutgoingSender, senderAddresses } from "./sender"

export function sendingTools<H extends MailAccount>(
  options: MailToolsOptions,
  sender: OutgoingSender<undefined, H>,
): BotConnectorToolDefinition<undefined, H>[] {
  const { tool } = toolsFor<undefined, H>()
  const { folders } = options

  const visibleOriginal = (run: MailRun<H>, id: string, withText: boolean) =>
    withMailbox(options, run, async (imap) => {
      const ref = parseMessageId(id)
      const item = withText ? await readContent(imap, ref) : await readItem(imap, ref)
      requireVisible(options, run, item)
      return originalOfItem(item, withText)
    })

  const messageSnapshot = (args: { readonly message_id: string }, run: MailRun<H>) =>
    withMailbox(options, run, async (imap) => {
      const ref = parseMessageId(args.message_id)
      const item = await readItem(imap, ref)
      requireVisible(options, run, item)
      return {
        from: item.message.from ?? "",
        subject: item.message.subject ?? "",
        date: item.message.date ?? "",
      } as ConnectorJson
    })

  const moveOne = (run: MailRun<H>, id: string, to: string) =>
    withMailbox(options, run, async (imap) => {
      const ref = parseMessageId(id)
      const item = await readItem(imap, ref)
      requireVisible(options, run, item)
      await openRef(imap, ref, "write")
      await imap.move([ref.uid], to)
    })

  return [
    tool({
      name: "list_addresses",
      description: "List the addresses this bot can send from. The main address is marked.",
      parameters: {},
      permission: "allow",
      preview: () => ({ title: "List the sender addresses?", fields: [] }),
      execute: async (_args, run) => {
        const { main, own } = senderAddresses(sender, run)
        return {
          text: own
            .map((address) => (address === main ? `- ${address} (main)` : `- ${address}`))
            .join("\n"),
          data: json({ addresses: [...own], main }),
        }
      },
    }),
    ...outgoingTools<undefined, H>({
      serviceId: options.service.id,
      sender,
      replyDescription:
        "Reply to a message: to its sender (or everyone with reply_all), subject 'Re: …', optionally quoting it. The preview shows the exact recipients and text.",
      original: (run, id, withText) => visibleOriginal(run, id, withText),
      forwarded: (run, id) =>
        withMailbox(options, run, async (imap) => {
          const content = await readContent(imap, parseMessageId(id))
          requireVisible(options, run, content)
          return forwardedOf(content)
        }),
      deliver: (run, message, forwardedFrom) =>
        deliver(
          options,
          run,
          message,
          forwardedFrom === undefined ? undefined : parseMessageId(forwardedFrom),
        ),
    }),
    tool({
      name: "trash",
      description: "Move a message to the trash.",
      parameters: { message_id: { type: "string", required: true } },
      permission: "ask",
      async snapshot(args, run) {
        if (parseMessageId(args.message_id).folder === folders.trash) {
          throw new Error(`${args.message_id} is in the trash already`)
        }
        return messageSnapshot(args, run)
      },
      preview: (args, snapshot) => ({
        title: "Move this message to the trash?",
        fields: messageFactFields(args.message_id, snapshot),
      }),
      execute: async (args, run) => {
        if (parseMessageId(args.message_id).folder === folders.trash) {
          throw new Error(`${args.message_id} is in the trash already`)
        }
        await moveOne(run, args.message_id, folders.trash)
        return { text: `Moved ${args.message_id} to the trash.`, data: { id: args.message_id } }
      },
    }),
    tool({
      name: "untrash",
      description: `Take a message out of the trash, back to ${folders.inbox}.`,
      parameters: { message_id: { type: "string", required: true } },
      permission: "ask",
      async snapshot(args, run) {
        if (parseMessageId(args.message_id).folder !== folders.trash) {
          throw new Error(`${args.message_id} is not in the trash`)
        }
        return messageSnapshot(args, run)
      },
      preview: (args, snapshot) => ({
        title: "Take this message out of the trash?",
        fields: messageFactFields(args.message_id, snapshot),
      }),
      execute: async (args, run) => {
        if (parseMessageId(args.message_id).folder !== folders.trash) {
          throw new Error(`${args.message_id} is not in the trash`)
        }
        await moveOne(run, args.message_id, folders.inbox)
        return { text: `Took ${args.message_id} out of the trash.`, data: { id: args.message_id } }
      },
    }),
  ]
}
