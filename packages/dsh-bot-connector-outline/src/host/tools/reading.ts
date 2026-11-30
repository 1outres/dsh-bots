import type { BotConnectorToolDefinition, ConnectorJson } from "@1outres/dsh-bot-core"
import { oneLine, untrusted } from "@1outres/dsh-bot-mail"
import { accessOf, type OutlineAccess, type OutlineRun } from "../access"
import { audienceOf, audienceText, documentFacts, stateText } from "../model/facts"
import { draftPrivacy } from "../model/privacy"
import { proseMirrorText } from "../model/prosemirror"
import { documentData, documentLine, fittedBody, moreText, paginationData } from "../model/text"
import type { OutlineCollection, OutlineComment, OutlineDocument } from "../outline/answers"
import { documentParameter, pageOf, pageParameters, tool, UNTRUSTED } from "./kit"

export const DOCUMENT_RESULT_CHARS = 100_000
const LIST_RESULT_CHARS = 64_000

const STATUSES = ["published", "draft", "archived"] as const

const snippetOf = (context: string | null | undefined) =>
  oneLine((context ?? "").replace(/<\/?b>/g, "**"))

async function stateLine(
  run: OutlineRun,
  document: OutlineDocument,
): Promise<{ text: string; privateDraft?: boolean }> {
  const access = accessOf(run)
  const facts = documentFacts(access.server, document)
  if (facts.published) {
    const where = facts.collectionId === null ? "" : ` in the collection ${facts.collectionId}`
    return { text: `${stateText(facts)}${where}` }
  }
  const privacy = await draftPrivacy(access.client, document, access.me, run.signal)
  return privacy.private
    ? {
        text: "private draft (only this account can see it; change it with outline_update_draft)",
        privateDraft: true,
      }
    : { text: `draft, not private: ${privacy.reason}`, privateDraft: false }
}

function collectionData(server: string, collection: OutlineCollection): ConnectorJson {
  return {
    id: collection.id,
    name: collection.name,
    url: `${server}${collection.url}`,
    audience: audienceOf(collection),
  }
}

function commentData(comment: OutlineComment): ConnectorJson {
  return {
    id: comment.id,
    text: proseMirrorText(comment.data),
    by: comment.createdBy?.name ?? null,
    createdAt: comment.createdAt,
    updatedAt: comment.updatedAt,
    parentCommentId: comment.parentCommentId,
    resolved: comment.resolvedAt !== null,
    ...(comment.anchorText === undefined || comment.anchorText === null || comment.anchorText === ""
      ? {}
      : { anchorText: comment.anchorText }),
  }
}

function commentLine(comment: OutlineComment): string {
  const reply = comment.parentCommentId === null ? "" : ` (reply to ${comment.parentCommentId})`
  const resolved = comment.resolvedAt === null ? "" : " (resolved)"
  const anchor =
    comment.anchorText === undefined || comment.anchorText === null || comment.anchorText === ""
      ? ""
      : ` on "${oneLine(comment.anchorText)}"`
  return `- ${comment.id} by ${comment.createdBy?.name ?? "someone"} at ${comment.createdAt}${reply}${resolved}${anchor}: ${proseMirrorText(comment.data)}`
}

export function readingTools(): BotConnectorToolDefinition<undefined, OutlineAccess>[] {
  return [
    tool({
      name: "search",
      description: `Search the Outline documents this account can read by words; each match comes with a snippet. It finds published documents and the account's own drafts. ${UNTRUSTED}`,
      parameters: {
        query: { type: "string", required: true },
        collection_id: { type: "string", description: "Only this collection." },
        status: { type: "string", enum: STATUSES, description: "Only documents in this state." },
        ...pageParameters,
      },
      permission: "allow",
      readOnly: true,
      maxResultChars: LIST_RESULT_CHARS,
      preview: (args) => ({
        title: "Search Outline?",
        fields: [{ label: "Query", value: args.query }],
      }),
      async execute(args, run) {
        const access = accessOf(run)
        const found = await access.client.search(
          {
            query: args.query,
            ...(args.collection_id === undefined ? {} : { collectionId: args.collection_id }),
            ...(args.status === undefined ? {} : { status: args.status }),
            ...pageOf(args),
          },
          run.signal,
        )
        const results = found.items.map((hit) => ({
          facts: documentFacts(access.server, hit.document),
          hit,
        }))
        return {
          text:
            results.length === 0
              ? "No documents found."
              : `${untrusted(
                  "Outline search results",
                  results
                    .map(({ facts, hit }) => `${documentLine(facts)}\n  ${snippetOf(hit.context)}`)
                    .join("\n"),
                )}\n${moreText(found.pagination, results.length)}`,
          data: {
            results: results.map(({ facts, hit }) => ({
              ...documentData(facts),
              updatedAt: hit.document.updatedAt,
              context: snippetOf(hit.context),
            })),
            pagination: paginationData(found.pagination),
          },
        }
      },
    }),
    tool({
      name: "get_document",
      description: `Read one Outline document: its markdown, link, state (published, private draft or draft others can open) and revision. A long text comes in parts: call again with the offset it gives. ${UNTRUSTED}`,
      parameters: {
        document_id: documentParameter,
        offset: { type: "integer", description: "Start at this character of the text; default 0." },
      },
      permission: "allow",
      readOnly: true,
      maxResultChars: DOCUMENT_RESULT_CHARS,
      preview: (args) => ({
        title: "Read this Outline document?",
        fields: [{ label: "Document", value: args.document_id }],
      }),
      async execute(args, run) {
        const access = accessOf(run)
        const document = await access.client.document(args.document_id, run.signal)
        const facts = documentFacts(access.server, document)
        const state = await stateLine(run, document)
        const header = [
          `Document ${facts.id}: ${oneLine(facts.title)}`,
          `Link: ${facts.url}`,
          `State: ${state.text}`,
          `Revision: ${facts.revision}`,
          `Updated: ${document.updatedAt}${document.updatedBy ? ` by ${oneLine(document.updatedBy.name)}` : ""}`,
        ].join("\n")
        const offset = args.offset ?? 0
        const body = fittedBody(
          `Outline document ${facts.id}`,
          document.text,
          offset,
          DOCUMENT_RESULT_CHARS - header.length - 1,
          (next) => `call outline_get_document again with offset ${next}`,
        )
        return {
          text: `${header}\n${body.text}`,
          data: {
            document: documentData(facts),
            ...(state.privateDraft === undefined ? {} : { privateDraft: state.privateDraft }),
            text: { offset, shown: body.shown, total: document.text.length },
          },
        }
      },
    }),
    tool({
      name: "list_documents",
      description: `List Outline documents, newest change first, in a collection or under a parent document. Without status it lists published documents; draft adds the account's own drafts. ${UNTRUSTED}`,
      parameters: {
        collection_id: { type: "string" },
        parent_document_id: {
          type: "string",
          description: "Only the documents right under this one.",
        },
        status: { type: "string", enum: STATUSES },
        sort: { type: "string", enum: ["updatedAt", "createdAt", "publishedAt", "index", "title"] },
        direction: { type: "string", enum: ["ASC", "DESC"] },
        ...pageParameters,
      },
      permission: "allow",
      readOnly: true,
      maxResultChars: LIST_RESULT_CHARS,
      preview: (args) => ({
        title: "List Outline documents?",
        fields: [{ label: "Collection", value: args.collection_id ?? "all" }],
      }),
      async execute(args, run) {
        const access = accessOf(run)
        const found = await access.client.documents(
          {
            ...(args.collection_id === undefined ? {} : { collectionId: args.collection_id }),
            ...(args.parent_document_id === undefined
              ? {}
              : { parentDocumentId: args.parent_document_id }),
            ...(args.status === undefined ? {} : { status: args.status }),
            ...(args.sort === undefined ? {} : { sort: args.sort }),
            ...(args.direction === undefined ? {} : { direction: args.direction }),
            ...pageOf(args),
          },
          run.signal,
        )
        return listed(access.server, found.items, found.pagination, "No documents.")
      },
    }),
    tool({
      name: "list_drafts",
      description: `List the drafts this account made, newest change first. A draft in a collection may be opened by that collection's readers; outline_get_document says whether a draft is private (only then outline_update_draft can change it). ${UNTRUSTED}`,
      parameters: { collection_id: { type: "string" }, ...pageParameters },
      permission: "allow",
      readOnly: true,
      maxResultChars: LIST_RESULT_CHARS,
      preview: () => ({ title: "List your Outline drafts?", fields: [] }),
      async execute(args, run) {
        const access = accessOf(run)
        const found = await access.client.drafts(
          {
            ...(args.collection_id === undefined ? {} : { collectionId: args.collection_id }),
            ...pageOf(args),
          },
          run.signal,
        )
        return listed(access.server, found.items, found.pagination, "No drafts.")
      },
    }),
    tool({
      name: "list_collections",
      description:
        "List the Outline collections this account can read, with who can see their documents (personal, members only, or the whole workspace).",
      parameters: { ...pageParameters },
      permission: "allow",
      readOnly: true,
      maxResultChars: LIST_RESULT_CHARS,
      preview: () => ({ title: "List the Outline collections?", fields: [] }),
      async execute(args, run) {
        const access = accessOf(run)
        const found = await access.client.collections(pageOf(args), run.signal)
        const collections = found.items.map((collection) =>
          collectionData(access.server, collection),
        )
        return {
          text:
            found.items.length === 0
              ? "No collections."
              : `${untrusted(
                  "Outline collections",
                  found.items
                    .map(
                      (collection) =>
                        `- ${oneLine(collection.name)} · id ${collection.id} · visible to ${audienceText(audienceOf(collection))} · ${access.server}${collection.url}`,
                    )
                    .join("\n"),
                )}\n${moreText(found.pagination, found.items.length)}`,
          data: { collections, pagination: paginationData(found.pagination) },
        }
      },
    }),
    tool({
      name: "get_collection",
      description: `Read one Outline collection: its name, link, description and who can see its documents. ${UNTRUSTED}`,
      parameters: { collection_id: { type: "string", required: true } },
      permission: "allow",
      readOnly: true,
      preview: (args) => ({
        title: "Read this Outline collection?",
        fields: [{ label: "Collection", value: args.collection_id }],
      }),
      async execute(args, run) {
        const access = accessOf(run)
        const collection = await access.client.collection(args.collection_id, run.signal)
        return {
          text: [
            `Collection ${collection.id}: ${oneLine(collection.name)}`,
            `Link: ${access.server}${collection.url}`,
            `Visible to: ${audienceText(audienceOf(collection))}`,
            untrusted(
              `Outline collection ${collection.id} description`,
              collection.description ?? "",
            ),
          ].join("\n"),
          data: {
            collection: collectionData(access.server, collection),
            description: collection.description ?? "",
          },
        }
      },
    }),
    tool({
      name: "list_comments",
      description: `List the comments on an Outline document, oldest first, as plain text (mentions as @Name). ${UNTRUSTED}`,
      parameters: {
        document_id: documentParameter,
        parent_comment_id: { type: "string", description: "Only the replies to this comment." },
        status: { type: "string", enum: ["resolved", "unresolved"] },
        ...pageParameters,
      },
      permission: "allow",
      readOnly: true,
      maxResultChars: LIST_RESULT_CHARS,
      preview: (args) => ({
        title: "List the comments of this Outline document?",
        fields: [{ label: "Document", value: args.document_id }],
      }),
      async execute(args, run) {
        const access = accessOf(run)
        const found = await access.client.comments(
          {
            documentId: args.document_id,
            ...(args.parent_comment_id === undefined
              ? {}
              : { parentCommentId: args.parent_comment_id }),
            ...(args.status === undefined ? {} : { status: args.status }),
            ...pageOf(args),
          },
          run.signal,
        )
        return {
          text:
            found.items.length === 0
              ? "No comments."
              : `${untrusted(
                  `Outline comments on ${args.document_id}`,
                  found.items.map(commentLine).join("\n"),
                )}\n${moreText(found.pagination, found.items.length)}`,
          data: {
            comments: found.items.map(commentData),
            pagination: paginationData(found.pagination),
          },
        }
      },
    }),
  ]
}

function listed(
  server: string,
  documents: readonly OutlineDocument[],
  pagination: Parameters<typeof moreText>[0],
  empty: string,
) {
  const facts = documents.map((document) => documentFacts(server, document))
  return {
    text:
      facts.length === 0
        ? empty
        : `${untrusted("Outline documents", facts.map(documentLine).join("\n"))}\n${moreText(pagination, facts.length)}`,
    data: { documents: facts.map(documentData), pagination: paginationData(pagination) },
  }
}
