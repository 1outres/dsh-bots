import type { BotConnectorToolDefinition, ConnectorPreviewField } from "@1outres/dsh-bot-core"
import { oneLine } from "@1outres/dsh-bot-mail"
import { z } from "zod"
import { accessOf, type OutlineAccess, type OutlineRun } from "../access"
import { editOf, editRequest, editText } from "../model/edits"
import { type CollectionFacts, collectionFacts, documentFacts } from "../model/facts"
import { mentionedNames } from "../model/mentions"
import { documentData } from "../model/text"
import type { OutlineDocument } from "../outline/answers"
import { documentParameter, editParameters, MARKDOWN, MENTIONS, tool } from "./kit"
import {
  approvedSnapshot,
  CollectionFactsSchema,
  collectionFields,
  collectionName,
  collectionOf,
  mentionFields,
  nowFacts,
  requireActive,
  sameContent,
  sameLocation,
  shownSnapshot,
  snapshotOf,
  type Target,
  TargetSchema,
  targetFields,
  targetOf,
  targetOfDocument,
} from "./targets"

const DRAFT_IN_COLLECTION =
  "Outline 1.13 and earlier let anyone who can read the collection open this draft by its link."

const PERSONAL_PUBLISHES = "Outline publishes a draft that moves into a personal collection."

const PlaceSchema = z.object({
  collection: CollectionFactsSchema,
  parent: TargetSchema.nullable(),
})

type Place = z.infer<typeof PlaceSchema>

const PublishSchema = TargetSchema.extend({
  into: CollectionFactsSchema,
  mentions: z.array(z.string()),
})

const MoveSchema = TargetSchema.extend({ to: PlaceSchema })

const RestoreSchema = TargetSchema.extend({ into: CollectionFactsSchema })

async function destinationOf(run: OutlineRun, collectionId: string): Promise<CollectionFacts> {
  const lookup = await accessOf(run).client.lookCollection(collectionId, run.signal)
  switch (lookup.kind) {
    case "readable":
      return collectionFacts(lookup.collection)
    case "unreadable":
      throw new Error(
        `this account cannot read the collection ${collectionId}, or it is gone; give another collection_id`,
      )
  }
}

async function sameAudience(run: OutlineRun, shown: CollectionFacts) {
  const now = await collectionOf(run, shown.id)
  return now.audience === shown.audience
    ? { proceed: true as const }
    : {
        proceed: false as const,
        reason: "who can see the collection changed since it was shown for approval",
      }
}

const draftNote = (published: boolean, into: CollectionFacts): ConnectorPreviewField[] =>
  !published && into.audience !== "personal" ? [{ label: "Note", value: DRAFT_IN_COLLECTION }] : []

interface PlaceArguments {
  readonly collection_id?: string
  readonly parent_document_id?: string
}

type PlaceRequest =
  | { readonly kind: "collection"; readonly collectionId: string }
  | { readonly kind: "parent"; readonly parentDocumentId: string }

function placeRequest(args: PlaceArguments, missing: string): PlaceRequest {
  if (args.parent_document_id !== undefined) {
    if (args.collection_id !== undefined) {
      throw new Error(
        "give collection_id or parent_document_id, not both: a child goes into its parent's collection",
      )
    }
    return { kind: "parent", parentDocumentId: args.parent_document_id }
  }
  if (args.collection_id !== undefined)
    return { kind: "collection", collectionId: args.collection_id }
  throw new Error(missing)
}

const placeFields = (request: PlaceRequest) => {
  switch (request.kind) {
    case "collection":
      return { collectionId: request.collectionId }
    case "parent":
      return { parentDocumentId: request.parentDocumentId }
  }
}

async function placeOf(run: OutlineRun, request: PlaceRequest): Promise<Place> {
  switch (request.kind) {
    case "collection": {
      return { collection: await collectionOf(run, request.collectionId), parent: null }
    }
    case "parent": {
      const parent = await targetOf(run, request.parentDocumentId)
      if (!parent.document.published)
        throw new Error("the parent document is a draft; Outline puts nothing under a draft")
      if (parent.document.collectionId === null) {
        throw new Error("the parent document is in no collection")
      }
      return { collection: await collectionOf(run, parent.document.collectionId), parent }
    }
  }
}

function placeChanged(shown: Place, now: Place) {
  if (
    shown.collection.id !== now.collection.id ||
    shown.collection.audience !== now.collection.audience
  ) {
    return {
      proceed: false as const,
      reason: "the collection changed since it was shown for approval",
    }
  }
  if (shown.parent !== null && now.parent !== null)
    return sameLocation(shown.parent.document, now.parent.document)
  return { proceed: true as const }
}

function placeFieldsOf(label: string, place: Place): ConnectorPreviewField[] {
  return [
    ...collectionFields(label, place.collection),
    ...(place.parent === null
      ? []
      : [{ label: "Under", value: oneLine(place.parent.document.title) }]),
  ]
}

const result = (run: OutlineRun, verb: string, document: OutlineDocument) => {
  const facts = documentFacts(accessOf(run).server, document)
  return {
    text: `${verb} ${facts.id} "${oneLine(facts.title)}" (revision ${facts.revision}, ${facts.published ? "published" : "draft"}): ${facts.url}`,
    data: { document: documentData(facts) },
  }
}

function publishInto(
  document: OutlineDocument,
  target: Pick<Target, "document" | "collection">,
  args: { readonly collection_id?: string },
): string {
  if (document.publishedAt !== null) throw new Error(`${document.title} is already published`)
  requireActive(target.document)
  if (document.collectionId === null) {
    if (args.collection_id === undefined)
      throw new Error("the draft is in no collection: give collection_id")
    return args.collection_id
  }
  if (args.collection_id !== undefined && args.collection_id !== document.collectionId) {
    const name = collectionName(target.collection)
    throw new Error(
      `the draft is in the collection ${name}, so Outline publishes it there; move it first with outline_move_document`,
    )
  }
  return document.collectionId
}

const shownTarget = (run: OutlineRun): Target | undefined => approvedSnapshot(TargetSchema, run)

export function documentTools(): BotConnectorToolDefinition<undefined, OutlineAccess>[] {
  const recheckContent = async (args: { readonly document_id: string }, run: OutlineRun) => {
    const shown = shownSnapshot(TargetSchema, run)
    return sameContent(shown.document, await nowFacts(run, args.document_id))
  }
  return [
    tool({
      name: "create_document",
      description: `Create an Outline document others can see: published (publish true) or a draft inside a collection (publish false), in collection_id or under parent_document_id. Asks the user first. For a draft only this account sees, use outline_create_draft instead. ${MARKDOWN} ${MENTIONS}`,
      parameters: {
        title: { type: "string", required: true, description: "At most 100 characters." },
        text: { type: "string", required: true, description: "The markdown body." },
        collection_id: { type: "string" },
        parent_document_id: {
          type: "string",
          description: "A published document to put it under (it goes into that collection).",
        },
        publish: {
          type: "boolean",
          required: true,
          description: "true publishes it now; false keeps it a draft inside the collection.",
        },
      },
      permission: "ask",
      snapshot: async (args, run) =>
        placeOf(
          run,
          placeRequest(
            args,
            "give collection_id or parent_document_id; for a private draft use outline_create_draft",
          ),
        ),
      preview: (args, snapshot) => {
        const place = snapshotOf(PlaceSchema, snapshot)
        return {
          title: args.publish
            ? "Publish a new Outline document?"
            : "Create a draft in an Outline collection?",
          fields: [
            { label: "Title", value: oneLine(args.title) },
            ...placeFieldsOf("Collection", place),
            ...(args.publish ? [] : [{ label: "Note", value: DRAFT_IN_COLLECTION }]),
            ...mentionFields(args.text),
          ],
          body: args.text,
        }
      },
      async recheck(args, run) {
        const shown = shownSnapshot(PlaceSchema, run)
        return placeChanged(shown, await placeOf(run, placeRequest(args, "no place")))
      },
      async execute(args, run) {
        const request = placeRequest(
          args,
          "give collection_id or parent_document_id; for a private draft use outline_create_draft",
        )
        const created = await accessOf(run).client.createDocument(
          {
            title: args.title,
            text: args.text,
            ...placeFields(request),
            ...(args.publish ? { publish: true as const } : {}),
          },
          run.signal,
        )
        return result(run, args.publish ? "Published" : "Created the draft", created)
      },
    }),
    tool({
      name: "update_document",
      description: `Change an Outline document other people can see (published, or a draft others can open). Asks the user first, then changes it only if nobody changed it in between. For the account's private drafts use outline_update_draft, which needs no approval. ${MARKDOWN} ${MENTIONS}`,
      parameters: { document_id: documentParameter, ...editParameters },
      permission: "ask",
      snapshot: async (args, run) => {
        editOf(args)
        const target = await targetOf(run, args.document_id)
        requireActive(target.document)
        return target
      },
      preview: (args, snapshot) => {
        const edit = editOf(args)
        return {
          title: "Change this Outline document?",
          fields: [
            ...targetFields(snapshotOf(TargetSchema, snapshot)),
            { label: "Edit", value: editText(edit) },
            ...(args.title === undefined
              ? []
              : [{ label: "New title", value: oneLine(args.title) }]),
            ...(args.find_text === undefined ? [] : [{ label: "Find", value: args.find_text }]),
            ...mentionFields(args.text),
          ],
          ...(args.text === undefined ? {} : { body: args.text }),
        }
      },
      recheck: recheckContent,
      async execute(args, run) {
        const edit = editOf(args)
        const shown = shownTarget(run)
        const updated = await accessOf(run).client.updateDocument(
          {
            id: args.document_id,
            ...editRequest(edit),
            ...(shown === undefined ? {} : { lastRevision: shown.document.revision }),
          },
          run.signal,
        )
        return result(run, "Changed", updated)
      },
    }),
    tool({
      name: "publish_document",
      description:
        "Publish an Outline draft, so everyone who can read its collection sees it and Outline sends its notifications (including to the people it mentions). Asks the user first. A draft with no collection needs collection_id; a draft in a collection is published there.",
      parameters: {
        document_id: documentParameter,
        collection_id: {
          type: "string",
          description: "The collection to publish into, only for a draft that has none.",
        },
      },
      permission: "ask",
      snapshot: async (args, run) => {
        const access = accessOf(run)
        const document = await access.client.document(args.document_id, run.signal)
        const target = await targetOfDocument(run, document)
        const into = await collectionOf(run, publishInto(document, target, args))
        return { ...target, into, mentions: [...mentionedNames(document.text)] }
      },
      preview: (_args, snapshot) => {
        const shown = snapshotOf(PublishSchema, snapshot)
        return {
          title: "Publish this Outline document?",
          fields: [
            ...targetFields(shown),
            ...collectionFields("Publish into", shown.into),
            ...(shown.mentions.length === 0
              ? []
              : [{ label: "Mentions (notified)", value: shown.mentions.join(", ") }]),
          ],
        }
      },
      async recheck(args, run) {
        const shown = shownSnapshot(PublishSchema, run)
        const document = sameContent(shown.document, await nowFacts(run, args.document_id))
        if (!document.proceed) return document
        return sameAudience(run, shown.into)
      },
      async execute(args, run) {
        const shown = approvedSnapshot(PublishSchema, run)
        const access = accessOf(run)
        const document = await access.client.document(args.document_id, run.signal)
        const target = { document: documentFacts(access.server, document), collection: null }
        const into = publishInto(document, target, args)
        const published = await access.client.updateDocument(
          {
            id: document.id,
            publish: true,
            ...(document.collectionId === null ? { collectionId: into } : {}),
            ...(shown === undefined ? {} : { lastRevision: shown.document.revision }),
          },
          run.signal,
        )
        return result(run, "Published", published)
      },
    }),
    tool({
      name: "move_document",
      description:
        "Move an Outline document into another collection or under another published document. Asks the user first. The people who can see it change with the collection, and a draft moved into a personal collection gets published.",
      parameters: {
        document_id: documentParameter,
        collection_id: { type: "string" },
        parent_document_id: { type: "string" },
        index: { type: "integer", description: "Its position among its new siblings, from 0." },
      },
      permission: "ask",
      snapshot: async (args, run) => {
        const target = await targetOf(run, args.document_id)
        requireActive(target.document)
        return {
          ...target,
          to: await placeOf(run, placeRequest(args, "give collection_id or parent_document_id")),
        }
      },
      preview: (_args, snapshot) => {
        const shown = snapshotOf(MoveSchema, snapshot)
        const publishes = !shown.document.published && shown.to.collection.audience === "personal"
        return {
          title: "Move this Outline document?",
          fields: [
            ...targetFields(shown),
            ...placeFieldsOf("Move into", shown.to),
            ...(publishes ? [{ label: "Note", value: PERSONAL_PUBLISHES }] : []),
            ...draftNote(shown.document.published, shown.to.collection),
          ],
        }
      },
      async recheck(args, run) {
        const shown = shownSnapshot(MoveSchema, run)
        const document = sameContent(shown.document, await nowFacts(run, args.document_id))
        if (!document.proceed) return document
        return placeChanged(shown.to, await placeOf(run, placeRequest(args, "no place")))
      },
      async execute(args, run) {
        const client = accessOf(run).client
        const id =
          approvedSnapshot(MoveSchema, run)?.document.id ??
          (await client.document(args.document_id, run.signal)).id
        const moved = await client.moveDocument(
          {
            id,
            ...placeFields(placeRequest(args, "give collection_id or parent_document_id")),
            ...(args.index === undefined ? {} : { index: args.index }),
          },
          run.signal,
        )
        const document = moved.find((entry) => entry.id === id)
        if (document === undefined) {
          throw new Error(`Outline's answer to documents.move does not include the document ${id}`)
        }
        return result(run, "Moved", document)
      },
    }),
    tool({
      name: "archive_document",
      description:
        "Archive a published Outline document: it leaves the collection's tree for everyone, and outline_restore_document brings it back. Asks the user first.",
      parameters: { document_id: documentParameter },
      permission: "ask",
      snapshot: async (args, run) => {
        const target = await targetOf(run, args.document_id)
        requireActive(target.document)
        if (!target.document.published) {
          throw new Error(
            `${target.document.title} is a draft; Outline archives only published documents`,
          )
        }
        return target
      },
      preview: (_args, snapshot) => ({
        title: "Archive this Outline document?",
        fields: targetFields(snapshotOf(TargetSchema, snapshot)),
      }),
      recheck: recheckContent,
      async execute(args, run) {
        const id = args.document_id
        return result(run, "Archived", await accessOf(run).client.archiveDocument(id, run.signal))
      },
    }),
    tool({
      name: "restore_document",
      description:
        "Bring back an archived Outline document, or one in the trash, into its collection (or collection_id). Asks the user first.",
      parameters: {
        document_id: documentParameter,
        collection_id: {
          type: "string",
          description: "Where to restore it, when its own collection is gone.",
        },
      },
      permission: "ask",
      snapshot: async (args, run) => {
        const target = await targetOf(run, args.document_id)
        if (target.document.place === "active") {
          throw new Error(`${target.document.title} is neither archived nor in the trash`)
        }
        const intoId = args.collection_id ?? target.document.collectionId
        if (intoId === null) {
          throw new Error(
            `${target.document.title} was in no collection, and Outline restores a document only into a collection: give collection_id`,
          )
        }
        return { ...target, into: await destinationOf(run, intoId) }
      },
      preview: (_args, snapshot) => {
        const shown = snapshotOf(RestoreSchema, snapshot)
        return {
          title: "Restore this Outline document?",
          fields: [
            ...targetFields(shown),
            ...collectionFields("Restore into", shown.into),
            ...draftNote(shown.document.published, shown.into),
          ],
        }
      },
      async recheck(args, run) {
        const shown = shownSnapshot(RestoreSchema, run)
        const document = sameContent(shown.document, await nowFacts(run, args.document_id))
        if (!document.proceed) return document
        return sameAudience(run, shown.into)
      },
      async execute(args, run) {
        const restored = await accessOf(run).client.restoreDocument(
          {
            id: args.document_id,
            ...(args.collection_id === undefined ? {} : { collectionId: args.collection_id }),
          },
          run.signal,
        )
        return result(run, "Restored", restored)
      },
    }),
    tool({
      name: "delete_document",
      description:
        "Move an Outline document to the trash, where Outline keeps it for a while (outline_restore_document brings it back). It never deletes for good. Asks the user first.",
      parameters: { document_id: documentParameter },
      permission: "ask",
      snapshot: async (args, run) => {
        const target = await targetOf(run, args.document_id)
        if (target.document.place === "trash")
          throw new Error(`${target.document.title} is already in the trash`)
        return target
      },
      preview: (_args, snapshot) => ({
        title: "Move this Outline document to the trash?",
        fields: targetFields(snapshotOf(TargetSchema, snapshot)),
      }),
      recheck: recheckContent,
      async execute(args, run) {
        const access = accessOf(run)
        const document = await access.client.document(args.document_id, run.signal)
        await access.client.deleteDocument(document.id, run.signal)
        const facts = { ...documentFacts(access.server, document), place: "trash" as const }
        return {
          text: `Moved ${facts.id} "${oneLine(facts.title)}" to the trash: ${facts.url}`,
          data: { document: documentData(facts) },
        }
      },
    }),
  ]
}
