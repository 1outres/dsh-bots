import type { BotConnectorToolDefinition, ConnectorJson } from "@1outres/dsh-bot-core"
import { oneLine } from "@1outres/dsh-bot-mail"
import { z } from "zod"
import { accessOf, type OutlineAccess, type OutlineRun } from "../access"
import { stateText } from "../model/facts"
import { proseMirrorText } from "../model/prosemirror"
import { documentData } from "../model/text"
import type { OutlineComment } from "../outline/answers"
import { documentParameter, MENTIONS, tool } from "./kit"
import {
  mentionFields,
  nowFacts,
  requireActive,
  sameLocation,
  shownSnapshot,
  snapshotOf,
  TargetSchema,
  targetFields,
  targetOf,
} from "./targets"

const COMMENT_MARKDOWN =
  "Text is markdown: bold, italic, code, links and lists; at most 10,000 characters."

const VISIBLE = "everyone who can read the document"

const CommentSnapshotSchema = TargetSchema.extend({
  comment: z.object({ id: z.string(), updatedAt: z.string(), text: z.string() }),
})

const commentParameter = { type: "string", required: true, description: "The comment id." } as const

const commentData = (comment: OutlineComment): ConnectorJson => ({
  id: comment.id,
  documentId: comment.documentId,
  parentCommentId: comment.parentCommentId,
  text: proseMirrorText(comment.data),
  updatedAt: comment.updatedAt,
})

async function commented(run: OutlineRun, verb: string, comment: OutlineComment) {
  const facts = await nowFacts(run, comment.documentId)
  return {
    text: `${verb} the comment ${comment.id} on "${oneLine(facts.title)}" (${stateText(facts)}): ${facts.url}`,
    data: { comment: commentData(comment), document: documentData(facts) },
  }
}

async function commentSnapshot(run: OutlineRun, commentId: string) {
  const comment = await accessOf(run).client.comment(commentId, run.signal)
  const target = await targetOf(run, comment.documentId)
  return {
    ...target,
    comment: { id: comment.id, updatedAt: comment.updatedAt, text: proseMirrorText(comment.data) },
  }
}

async function commentUnchanged(args: { readonly comment_id: string }, run: OutlineRun) {
  const shown = shownSnapshot(CommentSnapshotSchema, run)
  const now = await accessOf(run).client.comment(args.comment_id, run.signal)
  if (now.updatedAt !== shown.comment.updatedAt) {
    return {
      proceed: false as const,
      reason: "the comment changed since it was shown for approval; read it again",
    }
  }
  return sameLocation(shown.document, await nowFacts(run, shown.document.id))
}

export function commentTools(): BotConnectorToolDefinition<undefined, OutlineAccess>[] {
  return [
    tool({
      name: "create_comment",
      description: `Comment on an Outline document, or reply to a comment with parent_comment_id. Everyone who can read the document sees it. Asks the user first. ${COMMENT_MARKDOWN} ${MENTIONS}`,
      parameters: {
        document_id: documentParameter,
        text: { type: "string", required: true },
        parent_comment_id: { type: "string", description: "The comment to reply to." },
      },
      permission: "ask",
      snapshot: async (args, run) => {
        const target = await targetOf(run, args.document_id)
        requireActive(target.document)
        return target
      },
      preview: (args, snapshot) => ({
        title: "Comment on this Outline document?",
        fields: [
          ...targetFields(snapshotOf(TargetSchema, snapshot)),
          { label: "Visible to", value: VISIBLE },
          ...(args.parent_comment_id === undefined
            ? []
            : [{ label: "Reply to", value: args.parent_comment_id }]),
          ...mentionFields(args.text),
        ],
        body: args.text,
      }),
      async recheck(args, run) {
        const shown = shownSnapshot(TargetSchema, run)
        return sameLocation(shown.document, await nowFacts(run, args.document_id))
      },
      async execute(args, run) {
        const comment = await accessOf(run).client.createComment(
          {
            documentId: args.document_id,
            text: args.text,
            ...(args.parent_comment_id === undefined
              ? {}
              : { parentCommentId: args.parent_comment_id }),
          },
          run.signal,
        )
        return commented(run, "Wrote", comment)
      },
    }),
    tool({
      name: "update_comment",
      description: `Change the text of a comment this account wrote on Outline. Asks the user first. ${COMMENT_MARKDOWN} ${MENTIONS}`,
      parameters: { comment_id: commentParameter, text: { type: "string", required: true } },
      permission: "ask",
      snapshot: (args, run) => commentSnapshot(run, args.comment_id),
      preview: (args, snapshot) => {
        const shown = snapshotOf(CommentSnapshotSchema, snapshot)
        return {
          title: "Change this Outline comment?",
          fields: [
            ...targetFields(shown),
            { label: "Comment", value: shown.comment.id },
            { label: "Current text", value: shown.comment.text },
            ...mentionFields(args.text),
          ],
          body: args.text,
        }
      },
      recheck: commentUnchanged,
      async execute(args, run) {
        const comment = await accessOf(run).client.updateComment(
          args.comment_id,
          args.text,
          run.signal,
        )
        return commented(run, "Changed", comment)
      },
    }),
    tool({
      name: "delete_comment",
      description:
        "Delete a comment this account wrote on Outline (and its replies). Asks the user first.",
      parameters: { comment_id: commentParameter },
      permission: "ask",
      snapshot: (args, run) => commentSnapshot(run, args.comment_id),
      preview: (_args, snapshot) => {
        const shown = snapshotOf(CommentSnapshotSchema, snapshot)
        return {
          title: "Delete this Outline comment?",
          fields: [...targetFields(shown), { label: "Comment", value: shown.comment.id }],
          body: shown.comment.text,
        }
      },
      recheck: commentUnchanged,
      async execute(args, run) {
        const access = accessOf(run)
        const comment = await access.client.comment(args.comment_id, run.signal)
        await access.client.deleteComment(comment.id, run.signal)
        return commented(run, "Deleted", comment)
      },
    }),
  ]
}
