import type {
  BotConnectorRecheck,
  ConnectorJson,
  ConnectorPreviewField,
} from "@1outres/dsh-bot-core"
import { oneLine } from "@1outres/dsh-bot-mail"
import { z } from "zod"
import { accessOf, type OutlineRun } from "../access"
import {
  audienceText,
  type CollectionFacts,
  collectionFacts,
  type DocumentCollection,
  type DocumentFacts,
  documentFacts,
  samePlace,
  withPlace,
} from "../model/facts"
import { mentionedNames } from "../model/mentions"
import { draftPrivacy } from "../model/privacy"
import type { OutlineDocument } from "../outline/answers"

const DocumentFactsSchema = z.object({
  id: z.string(),
  title: z.string(),
  url: z.string(),
  published: z.boolean(),
  place: z.enum(["active", "archived", "trash"]),
  collectionId: z.string().nullable(),
  parentDocumentId: z.string().nullable(),
  revision: z.number().int(),
})

export const CollectionFactsSchema = z.object({
  id: z.string(),
  name: z.string(),
  audience: z.enum(["personal", "members", "workspace"]),
})

const DocumentCollectionSchema = z.discriminatedUnion("kind", [
  CollectionFactsSchema.extend({ kind: z.literal("readable") }),
  z.object({ kind: z.literal("unreadable"), id: z.string() }),
])

export const TargetSchema = z.object({
  document: DocumentFactsSchema,
  privateDraft: z.boolean().nullable(),
  collection: DocumentCollectionSchema.nullable(),
})

export type Target = z.infer<typeof TargetSchema>

export function snapshotOf<S extends z.ZodType>(
  schema: S,
  snapshot: ConnectorJson | undefined,
): z.infer<S> {
  if (snapshot === undefined) throw new Error("the action has no snapshot of what it acts on")
  const parsed = schema.safeParse(snapshot)
  if (!parsed.success) throw new Error("the action's snapshot is not one this connector made")
  return parsed.data
}

export function approvedSnapshot<S extends z.ZodType>(
  schema: S,
  run: OutlineRun,
): z.infer<S> | undefined {
  switch (run.trigger.kind) {
    case "call":
      return undefined
    case "approval":
      return snapshotOf(schema, run.trigger.snapshot)
  }
}

export function shownSnapshot<S extends z.ZodType>(schema: S, run: OutlineRun): z.infer<S> {
  switch (run.trigger.kind) {
    case "call":
      throw new Error("only an approved action has a snapshot to check")
    case "approval":
      return snapshotOf(schema, run.trigger.snapshot)
  }
}

export async function collectionOf(
  run: OutlineRun,
  collectionId: string,
): Promise<CollectionFacts> {
  return collectionFacts(await accessOf(run).client.collection(collectionId, run.signal))
}

export async function targetOf(run: OutlineRun, documentId: string): Promise<Target> {
  return targetOfDocument(run, await accessOf(run).client.document(documentId, run.signal))
}

export async function targetOfDocument(
  run: OutlineRun,
  document: OutlineDocument,
): Promise<Target> {
  const access = accessOf(run)
  const facts = documentFacts(access.server, document)
  const privacy = facts.published
    ? null
    : (await draftPrivacy(access.client, document, access.me, run.signal)).private
  return {
    document: facts,
    privateDraft: privacy,
    collection: await documentCollectionOf(run, document.collectionId),
  }
}

async function documentCollectionOf(
  run: OutlineRun,
  collectionId: string | null,
): Promise<DocumentCollection | null> {
  if (collectionId === null) return null
  const lookup = await accessOf(run).client.lookCollection(collectionId, run.signal)
  switch (lookup.kind) {
    case "readable":
      return { kind: "readable", ...collectionFacts(lookup.collection) }
    case "unreadable":
      return { kind: "unreadable", id: lookup.id }
  }
}

export function collectionName(collection: DocumentCollection | null): string {
  if (collection === null) return "none"
  switch (collection.kind) {
    case "readable":
      return oneLine(collection.name)
    case "unreadable":
      return `a collection this account cannot read (${collection.id})`
  }
}

function draftLabel(privateDraft: boolean | null): string {
  if (privateDraft === null) return "published"
  return privateDraft ? "private draft" : "draft others can open"
}

export const targetState = (target: Target): string =>
  withPlace(draftLabel(target.privateDraft), target.document.place)

export function targetFields(target: Target): ConnectorPreviewField[] {
  return [
    { label: "Document", value: oneLine(target.document.title) || "(untitled)" },
    { label: "Link", value: target.document.url },
    { label: "State", value: targetState(target) },
    { label: "Collection", value: collectionName(target.collection) },
    { label: "Revision", value: String(target.document.revision) },
  ]
}

export function collectionFields(
  label: string,
  collection: CollectionFacts,
): ConnectorPreviewField[] {
  return [
    { label, value: oneLine(collection.name) },
    { label: "Visible to", value: audienceText(collection.audience) },
  ]
}

export function mentionFields(markdown: string | undefined): ConnectorPreviewField[] {
  if (markdown === undefined) return []
  const names = mentionedNames(markdown)
  return names.length === 0 ? [] : [{ label: "Mentions (notified)", value: names.join(", ") }]
}

export async function nowFacts(run: OutlineRun, documentId: string): Promise<DocumentFacts> {
  const access = accessOf(run)
  return documentFacts(access.server, await access.client.document(documentId, run.signal))
}

const PROCEED: BotConnectorRecheck = { proceed: true }

export function sameContent(shown: DocumentFacts, now: DocumentFacts): BotConnectorRecheck {
  if (shown.revision !== now.revision) {
    return {
      proceed: false,
      reason: `the document changed since it was shown for approval (revision ${shown.revision}, now ${now.revision}); read it again`,
    }
  }
  return sameLocation(shown, now)
}

export function sameLocation(shown: DocumentFacts, now: DocumentFacts): BotConnectorRecheck {
  return samePlace(shown, now)
    ? PROCEED
    : {
        proceed: false,
        reason:
          "the document moved or changed its state since it was shown for approval; read it again",
      }
}

export function requireActive(facts: DocumentFacts): void {
  switch (facts.place) {
    case "active":
      return
    case "archived":
      throw new Error(`${facts.title} is archived: restore it first with outline_restore_document`)
    case "trash":
      throw new Error(
        `${facts.title} is in the trash: restore it first with outline_restore_document`,
      )
  }
}
