import type { BotConnectorToolDefinition } from "@1outres/dsh-bot-core"
import { oneLine } from "@1outres/dsh-bot-mail"
import { accessOf, type OutlineAccess, type OutlineRun } from "../access"
import { editOf, editRequest, editText } from "../model/edits"
import { documentFacts } from "../model/facts"
import { draftPrivacy } from "../model/privacy"
import { documentData } from "../model/text"
import type { OutlineDocument } from "../outline/answers"
import { documentParameter, editParameters, MARKDOWN, MENTIONS, tool } from "./kit"

async function writeText(
  run: OutlineRun,
  created: OutlineDocument,
  text: string,
): Promise<OutlineDocument> {
  try {
    return await accessOf(run).client.updateDocument(
      { id: created.id, ...editRequest(editOf({ text })), lastRevision: created.revision },
      run.signal,
    )
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    throw new Error(
      `Outline made the private draft ${created.id} "${oneLine(created.title)}", but did not take its text: ${reason}. Write the text with outline_update_draft.`,
    )
  }
}

export function draftTools(): BotConnectorToolDefinition<undefined, OutlineAccess>[] {
  return [
    tool({
      name: "create_draft",
      description: `Create a private draft in Outline: no collection, no parent, not published, so only this account can see it. Write and change it freely (outline_update_draft); to show it to others, publish it with outline_publish_document, which asks the user first. ${MARKDOWN} ${MENTIONS}`,
      parameters: {
        title: { type: "string", required: true, description: "At most 100 characters." },
        text: { type: "string", required: true, description: "The markdown body." },
      },
      permission: "allow",
      preview: (args) => ({
        title: "Create a private Outline draft?",
        fields: [{ label: "Title", value: oneLine(args.title) }],
        body: args.text,
      }),
      async execute(args, run) {
        const access = accessOf(run)
        const created = await access.client.createDocument({ title: args.title }, run.signal)
        const written = args.text === "" ? created : await writeText(run, created, args.text)
        const facts = documentFacts(access.server, written)
        return {
          text: `Created the private draft ${facts.id} "${oneLine(facts.title)}" (revision ${facts.revision}): ${facts.url}`,
          data: { document: documentData(facts) },
        }
      },
    }),
    tool({
      name: "update_draft",
      description: `Change a private draft of this account: a draft it created with no collection (or in its personal collection) that nobody was added to, such as one outline_create_draft made. It reads the draft first and refuses any other document; change those with outline_update_document, which asks the user first. ${MARKDOWN} ${MENTIONS}`,
      parameters: { document_id: documentParameter, ...editParameters },
      permission: "allow",
      preview: (args) => ({
        title: "Change this private Outline draft?",
        fields: [
          { label: "Document", value: args.document_id },
          { label: "Edit", value: editText(editOf(args)) },
        ],
        ...(args.text === undefined ? {} : { body: args.text }),
      }),
      async execute(args, run) {
        const edit = editOf(args)
        const access = accessOf(run)
        const document = await access.client.document(args.document_id, run.signal)
        const privacy = await draftPrivacy(access.client, document, access.me, run.signal)
        if (!privacy.private) {
          throw new Error(
            `"${oneLine(document.title)}" is not a private draft of this account: ${privacy.reason}. Use outline_update_document, which asks the user first`,
          )
        }
        const updated = await access.client.updateDocument(
          { id: document.id, ...editRequest(edit), lastRevision: document.revision },
          run.signal,
        )
        const facts = documentFacts(access.server, updated)
        return {
          text: `Changed the private draft ${facts.id} "${oneLine(facts.title)}" (now revision ${facts.revision}): ${facts.url}`,
          data: { document: documentData(facts) },
        }
      },
    }),
  ]
}
