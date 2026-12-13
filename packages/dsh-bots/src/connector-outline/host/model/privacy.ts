import type { OutlineIdentity } from "../access"
import type { OutlineCollection, OutlineDocument } from "../outline/answers"
import type { OutlineClient } from "../outline/client"

export type DraftPrivacy =
  | { readonly private: true }
  | { readonly private: false; readonly reason: string }

const open = (reason: string): DraftPrivacy => ({ private: false, reason })

const count = (size: number, one: string, many: string) => `${size} ${size === 1 ? one : many}`

export type DraftShape =
  | { readonly kind: "private" }
  | { readonly kind: "not-private"; readonly reason: string }
  | { readonly kind: "needs-collection"; readonly collectionId: string }

export function draftShape(document: OutlineDocument, me: OutlineIdentity): DraftShape {
  if (document.publishedAt !== null) return { kind: "not-private", reason: "it is published" }
  if (document.deletedAt !== null) return { kind: "not-private", reason: "it is in the trash" }
  if (document.createdBy?.id !== me.userId) {
    return { kind: "not-private", reason: "another user created it" }
  }
  if (document.collectionId === null) {
    return document.parentDocumentId === null
      ? { kind: "private" }
      : { kind: "not-private", reason: "it has a parent document" }
  }
  if (document.ownerId === me.userId) return { kind: "private" }
  return { kind: "needs-collection", collectionId: document.collectionId }
}

export function collectionPrivacy(
  collection: OutlineCollection,
  me: OutlineIdentity,
): DraftPrivacy {
  return collection.ownerId === me.userId
    ? { private: true }
    : open(
        `it is in the collection ${collection.name}, whose readers can open it by its link on Outline 1.13 and earlier`,
      )
}

export interface DraftSharing {
  readonly users: readonly string[]
  readonly groups: readonly string[]
  readonly publicLinks: readonly string[]
}

export function sharingPrivacy(sharing: DraftSharing, me: OutlineIdentity): DraftPrivacy {
  const others = sharing.users.filter((user) => user !== me.userId)
  if (others.length > 0)
    return open(`it is shared with ${count(others.length, "person", "people")}`)
  if (sharing.groups.length > 0) {
    return open(`it is shared with ${count(sharing.groups.length, "group", "groups")}`)
  }
  if (sharing.publicLinks.length > 0) {
    return open(
      sharing.publicLinks.length === 1
        ? "it has a public share link"
        : `it has ${sharing.publicLinks.length} public share links`,
    )
  }
  return { private: true }
}

export async function draftPrivacy(
  client: OutlineClient,
  document: OutlineDocument,
  me: OutlineIdentity,
  signal: AbortSignal,
): Promise<DraftPrivacy> {
  const shape = draftShape(document, me)
  switch (shape.kind) {
    case "not-private":
      return open(shape.reason)
    case "needs-collection": {
      const lookup = await client.lookCollection(shape.collectionId, signal)
      if (lookup.kind === "unreadable")
        return open("it is in a collection this account cannot read")
      const placed = collectionPrivacy(lookup.collection, me)
      if (!placed.private) return placed
      break
    }
    case "private":
      break
  }
  const [users, groups, publicLinks] = await Promise.all([
    client.memberUsers(document.id, signal),
    client.memberGroups(document.id, signal),
    client.publicShares(document.id, signal),
  ])
  return sharingPrivacy({ users, groups, publicLinks }, me)
}
