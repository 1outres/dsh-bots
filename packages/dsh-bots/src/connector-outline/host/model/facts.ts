import type { OutlineCollection, OutlineDocument } from "../outline/answers"

export type DocumentPlace = "active" | "archived" | "trash"

export type DocumentFacts = {
  readonly id: string
  readonly title: string
  readonly url: string
  readonly published: boolean
  readonly place: DocumentPlace
  readonly collectionId: string | null
  readonly parentDocumentId: string | null
  readonly revision: number
}

export type Audience = "personal" | "members" | "workspace"

export type CollectionFacts = {
  readonly id: string
  readonly name: string
  readonly audience: Audience
}

export const documentUrl = (server: string, document: OutlineDocument) => `${server}${document.url}`

function placeOf(document: OutlineDocument): DocumentPlace {
  if (document.deletedAt !== null) return "trash"
  if (document.archivedAt !== null) return "archived"
  return "active"
}

export function documentFacts(server: string, document: OutlineDocument): DocumentFacts {
  return {
    id: document.id,
    title: document.title,
    url: documentUrl(server, document),
    published: document.publishedAt !== null,
    place: placeOf(document),
    collectionId: document.collectionId,
    parentDocumentId: document.parentDocumentId,
    revision: document.revision,
  }
}

export function audienceOf(collection: OutlineCollection): Audience {
  if (collection.ownerId !== undefined && collection.ownerId !== null) return "personal"
  return collection.permission === null ? "members" : "workspace"
}

export function collectionFacts(collection: OutlineCollection): CollectionFacts {
  return { id: collection.id, name: collection.name, audience: audienceOf(collection) }
}

export type DocumentCollection =
  | ({ readonly kind: "readable" } & CollectionFacts)
  | { readonly kind: "unreadable"; readonly id: string }

export function audienceText(audience: Audience): string {
  switch (audience) {
    case "personal":
      return "only you (a personal collection)"
    case "members":
      return "the members of this collection"
    case "workspace":
      return "every member of the workspace (not guests)"
  }
}

export function withPlace(label: string, place: DocumentPlace): string {
  switch (place) {
    case "active":
      return label
    case "archived":
      return `${label} · archived`
    case "trash":
      return `${label} · in the trash`
  }
}

export const stateText = (facts: Pick<DocumentFacts, "published" | "place">): string =>
  withPlace(facts.published ? "published" : "draft", facts.place)

export const samePlace = (shown: DocumentFacts, now: DocumentFacts) =>
  shown.id === now.id &&
  shown.published === now.published &&
  shown.place === now.place &&
  shown.collectionId === now.collectionId &&
  shown.parentDocumentId === now.parentDocumentId
