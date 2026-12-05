import type {
  BotConnectorRun,
  BotConnectorToolDefinition,
  ConnectorJson,
} from "@1outres/dsh-bot-core"
import type { MailAccount } from "../access/mailbox"
import type { ImapSession, MailFlag } from "../imap/contract"
import { json, oneLine, untrusted } from "../kit/text"
import { toolsFor } from "../kit/tools"
import { fieldsNamed } from "../model/message"
import { type MailRun, type MailToolsOptions, withMailbox } from "./context"
import { byFolder, type MessageRef, openRef, parseMessageId } from "./ids"
import { folderPath, labelPath, moveSource, moveTarget, placeOf } from "./policy"
import { type MailItem, readItems } from "./reading"

const MARKS: Readonly<Record<string, { readonly flag: MailFlag; readonly on: boolean }>> = {
  read: { flag: "\\Seen", on: true },
  unread: { flag: "\\Seen", on: false },
  starred: { flag: "\\Flagged", on: true },
  unstarred: { flag: "\\Flagged", on: false },
}

const ids = (description: string) =>
  ({ type: "array", items: { type: "string" }, required: true, description }) as const

async function requireFolder(imap: ImapSession, path: string, what: string, hint: string) {
  const folders = await imap.folders()
  if (!folders.some((folder) => folder.path === path && folder.selectable)) {
    throw new Error(`there is no ${what}: ${hint}`)
  }
}

async function eachGroup(
  imap: ImapSession,
  messageIds: readonly string[],
  work: (refs: readonly MessageRef[]) => Promise<void>,
): Promise<number> {
  let count = 0
  for (const refs of byFolder(messageIds)) {
    const [first] = refs
    if (first === undefined) continue
    await openRef(imap, first, "write")
    await work(refs)
    count += refs.length
  }
  return count
}

const uidsOf = (refs: readonly MessageRef[]) => refs.map((ref) => ref.uid)

const countSnapshot = (path: string) => (imap: ImapSession) =>
  imap.open(path, "read").then((folder) => ({ messages: folder.exists }) as ConnectorJson)

function countOf(snapshot: ConnectorJson | undefined): number {
  const messages = (snapshot as { messages?: unknown } | null | undefined)?.messages
  if (typeof messages !== "number") throw new Error("the action has no snapshot of the folder")
  return messages
}

export function organizingTools<H extends MailAccount>(
  options: MailToolsOptions,
): BotConnectorToolDefinition<BotConnectorRun<H>>[] {
  const { tool } = toolsFor<H>()
  const { service, folders } = options

  const stableIdOf = (item: MailItem) => {
    const values = fieldsNamed(item.message, folders.stableIdHeader)
    if (values.length !== 1 || values[0] === undefined || values[0] === "") {
      throw new Error(
        `message ${item.id} has no ${folders.stableIdHeader}, so its label cannot be found`,
      )
    }
    return values[0]
  }

  const removeLabel = async (imap: ImapSession, refs: readonly MessageRef[], path: string) => {
    const [first] = refs
    if (first === undefined) return 0
    if (first.folder === path) {
      await openRef(imap, first, "write")
      await imap.expunge(uidsOf(refs))
      return refs.length
    }
    const source = await openRef(imap, first, "read")
    const stableIds = (await readItems(imap, source, uidsOf(refs))).map(stableIdOf)
    const label = await imap.open(path, "write")
    const labeled: number[] = []
    for (const stableId of stableIds) {
      const found = await imap.search({
        anyHeader: [{ name: folders.stableIdHeader, value: stableId }],
      })
      const exact = (await readItems(imap, label, found)).filter((item) =>
        fieldsNamed(item.message, folders.stableIdHeader).includes(stableId),
      )
      if (exact.length > 1) {
        throw new Error(
          `more than one message in ${path} has the ${folders.stableIdHeader} ${stableId}`,
        )
      }
      labeled.push(...exact.map((item) => item.ref.uid))
    }
    if (labeled.length > 0) await imap.expunge(labeled)
    return labeled.length
  }

  const countRecheck = async (run: MailRun<H>, path: string) => {
    const shown = countOf(run.trigger.kind === "approval" ? run.trigger.snapshot : undefined)
    return withMailbox(options, run, async (imap) => {
      const listed = await imap.folders()
      if (!listed.some((folder) => folder.path === path)) {
        return { proceed: false as const, reason: `${path} is gone already` }
      }
      const now = (await imap.open(path, "read")).exists
      return now > shown
        ? {
            proceed: false as const,
            reason: `${path} has ${now} message${now === 1 ? "" : "s"} now, not ${shown}`,
          }
        : { proceed: true as const }
    })
  }

  return [
    tool({
      name: "list_folders",
      description: `List the mailbox's folders and labels. Labels are folders under ${folders.labelPrefix}; your own folders are under ${folders.folderPrefix}.`,
      parameters: {},
      permission: "allow",
      preview: () => ({ title: "List the folders?", fields: [] }),
      execute: (_args, run) =>
        withMailbox(options, run, async (imap) => {
          const listed = (await imap.folders())
            .filter((folder) => folder.selectable)
            .map((folder) => ({ path: folder.path, ...placeOf(folders, folder.path) }))
          return {
            text: untrusted(
              "folders",
              listed
                .map(
                  (folder) =>
                    `- ${oneLine(folder.path)} (${folder.kind}${folder.name === undefined ? "" : ` ${oneLine(folder.name)}`})`,
                )
                .join("\n"),
            ),
            data: json({ folders: listed }),
          }
        }),
    }),
    tool({
      name: "move",
      description: `Move messages to ${folders.inbox}, ${folders.archive} or one of your folders under ${folders.folderPrefix}. The trash is ${service.id}_trash; labels are ${service.id}_add_label.`,
      parameters: {
        message_ids: ids("1 to 100 message ids."),
        to: { type: "string", required: true, description: "The folder's path." },
      },
      permission: "allow",
      preview: (args) => ({
        title: "Move these messages?",
        fields: [
          { label: "Messages", value: args.message_ids.join(", ") },
          { label: "To", value: args.to },
        ],
      }),
      execute: (args, run) => {
        const to = moveTarget(folders, service, args.to)
        for (const id of args.message_ids) moveSource(folders, service, parseMessageId(id).folder)
        return withMailbox(options, run, async (imap) => {
          await requireFolder(imap, to, `folder ${to}`, `see ${service.id}_list_folders`)
          const moved = await eachGroup(imap, args.message_ids, (refs) =>
            imap.move(uidsOf(refs), to),
          )
          return { text: `Moved ${moved} message(s) to ${to}.`, data: { moved, to } }
        })
      },
    }),
    tool({
      name: "add_label",
      description: "Put a label on messages. They stay where they are.",
      parameters: {
        message_ids: ids("1 to 100 message ids."),
        label: { type: "string", required: true, description: "The label's name." },
      },
      permission: "allow",
      preview: (args) => ({
        title: "Label these messages?",
        fields: [
          { label: "Messages", value: args.message_ids.join(", ") },
          { label: "Label", value: args.label },
        ],
      }),
      execute: (args, run) => {
        const path = labelPath(folders, args.label)
        return withMailbox(options, run, async (imap) => {
          await requireFolder(
            imap,
            path,
            `label ${args.label}`,
            `create it with ${service.id}_create_label`,
          )
          const labeled = await eachGroup(imap, args.message_ids, (refs) =>
            imap.copy(uidsOf(refs), path),
          )
          return { text: `Labeled ${labeled} message(s) ${args.label}.`, data: { labeled } }
        })
      },
    }),
    tool({
      name: "remove_label",
      description: "Take a label off messages. They stay where they are.",
      parameters: {
        message_ids: ids("1 to 100 message ids."),
        label: { type: "string", required: true, description: "The label's name." },
      },
      permission: "allow",
      preview: (args) => ({
        title: "Take this label off these messages?",
        fields: [
          { label: "Messages", value: args.message_ids.join(", ") },
          { label: "Label", value: args.label },
        ],
      }),
      execute: (args, run) => {
        const path = labelPath(folders, args.label)
        return withMailbox(options, run, async (imap) => {
          await requireFolder(imap, path, `label ${args.label}`, `see ${service.id}_list_folders`)
          let removed = 0
          for (const refs of byFolder(args.message_ids))
            removed += await removeLabel(imap, refs, path)
          return {
            text: `Took the label ${args.label} off ${removed} message(s).`,
            data: { removed },
          }
        })
      },
    }),
    tool({
      name: "mark",
      description: "Mark messages as read, unread, starred or not starred.",
      parameters: {
        message_ids: ids("1 to 100 message ids."),
        as: { type: "string", required: true, enum: ["read", "unread", "starred", "unstarred"] },
      },
      permission: "allow",
      preview: (args) => ({
        title: "Mark these messages?",
        fields: [
          { label: "Messages", value: args.message_ids.join(", ") },
          { label: "As", value: args.as },
        ],
      }),
      execute: (args, run) => {
        const mark = MARKS[args.as]
        if (mark === undefined) throw new Error(`${args.as} is not a mark`)
        return withMailbox(options, run, async (imap) => {
          const marked = await eachGroup(imap, args.message_ids, (refs) =>
            mark.on
              ? imap.addFlags(uidsOf(refs), [mark.flag])
              : imap.removeFlags(uidsOf(refs), [mark.flag]),
          )
          return { text: `Marked ${marked} message(s) as ${args.as}.`, data: { marked } }
        })
      },
    }),
    tool({
      name: "create_folder",
      description: `Create one of your folders under ${folders.folderPrefix} (use "/" for a folder inside another).`,
      parameters: {
        path: { type: "string", required: true, description: "For example Clients/2026." },
      },
      permission: "allow",
      preview: (args) => ({
        title: "Create this folder?",
        fields: [{ label: "Folder", value: args.path }],
      }),
      execute: (args, run) => {
        const path = folderPath(folders, args.path)
        return withMailbox(options, run, async (imap) => {
          await imap.create(path)
          return { text: `Created the folder ${path}.`, data: { path } }
        })
      },
    }),
    tool({
      name: "create_label",
      description: "Create a label.",
      parameters: { name: { type: "string", required: true } },
      permission: "allow",
      preview: (args) => ({
        title: "Create this label?",
        fields: [{ label: "Label", value: args.name }],
      }),
      execute: (args, run) => {
        const path = labelPath(folders, args.name)
        return withMailbox(options, run, async (imap) => {
          await imap.create(path)
          return { text: `Created the label ${args.name}.`, data: { path } }
        })
      },
    }),
    tool({
      name: "rename_folder",
      description: `Rename or move one of your folders under ${folders.folderPrefix}.`,
      parameters: {
        path: { type: "string", required: true },
        new_path: { type: "string", required: true },
      },
      permission: "allow",
      preview: (args) => ({
        title: "Rename this folder?",
        fields: [
          { label: "Folder", value: args.path },
          { label: "New path", value: args.new_path },
        ],
      }),
      execute: (args, run) => {
        const from = folderPath(folders, args.path)
        const to = folderPath(folders, args.new_path)
        return withMailbox(options, run, async (imap) => {
          await imap.rename(from, to)
          return { text: `Renamed the folder ${from} to ${to}.`, data: { from, to } }
        })
      },
    }),
    tool({
      name: "rename_label",
      description: "Rename a label.",
      parameters: {
        name: { type: "string", required: true },
        new_name: { type: "string", required: true },
      },
      permission: "allow",
      preview: (args) => ({
        title: "Rename this label?",
        fields: [
          { label: "Label", value: args.name },
          { label: "New name", value: args.new_name },
        ],
      }),
      execute: (args, run) => {
        const from = labelPath(folders, args.name)
        const to = labelPath(folders, args.new_name)
        return withMailbox(options, run, async (imap) => {
          await imap.rename(from, to)
          return { text: `Renamed the label ${args.name} to ${args.new_name}.`, data: { from, to } }
        })
      },
    }),
    tool({
      name: "delete_folder",
      description: `Delete one of your folders under ${folders.folderPrefix}.`,
      parameters: { path: { type: "string", required: true } },
      permission: "ask",
      snapshot: (args, run) =>
        withMailbox(options, run, countSnapshot(folderPath(folders, args.path))),
      preview: (args, snapshot) => ({
        title: `Delete this folder? ${service.name} decides where its messages go.`,
        fields: [
          { label: "Folder", value: args.path },
          { label: "Messages in it", value: String(countOf(snapshot)) },
        ],
      }),
      recheck: (args, run) => countRecheck(run, folderPath(folders, args.path)),
      execute: (args, run) => {
        const path = folderPath(folders, args.path)
        return withMailbox(options, run, async (imap) => {
          await imap.delete(path)
          return { text: `Deleted the folder ${path}.`, data: { path } }
        })
      },
    }),
    tool({
      name: "delete_label",
      description: "Delete a label. Its messages stay where they are.",
      parameters: { name: { type: "string", required: true } },
      permission: "ask",
      snapshot: (args, run) =>
        withMailbox(options, run, countSnapshot(labelPath(folders, args.name))),
      preview: (args, snapshot) => ({
        title: "Delete this label? Its messages stay where they are.",
        fields: [
          { label: "Label", value: args.name },
          { label: "Messages with it", value: String(countOf(snapshot)) },
        ],
      }),
      recheck: (args, run) => countRecheck(run, labelPath(folders, args.name)),
      execute: (args, run) => {
        const path = labelPath(folders, args.name)
        return withMailbox(options, run, async (imap) => {
          await imap.delete(path)
          return { text: `Deleted the label ${args.name}.`, data: { path } }
        })
      },
    }),
  ]
}
