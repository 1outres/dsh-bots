import { createServer, type IncomingMessage, type ServerResponse } from "node:http"
import type { AddressInfo } from "node:net"

export interface FakeUser {
  readonly id: string
  readonly name: string
  readonly email: string
}

export interface FakeKey {
  readonly user: string
  readonly scopes: readonly string[] | null
}

export interface FakeCollection {
  readonly id: string
  readonly urlId: string
  name: string
  description: string
  permission: "read" | "read_write" | null
  ownerId: string | null
  members: string[]
}

export interface FakeDocument {
  readonly id: string
  readonly urlId: string
  title: string
  text: string
  revision: number
  readonly createdById: string
  updatedById: string
  collectionId: string | null
  parentDocumentId: string | null
  publishedAt: string | null
  archivedAt: string | null
  deletedAt: string | null
  readonly createdAt: string
  updatedAt: string
}

export interface FakeComment {
  readonly id: string
  readonly documentId: string
  readonly parentCommentId: string | null
  data: unknown
  readonly createdById: string
  readonly createdAt: string
  updatedAt: string
  resolvedAt: string | null
}

export interface FakeAttachment {
  readonly id: string
  readonly key: string
  readonly name: string
  readonly size: number
  readonly contentType: string
  readonly documentId: string | null
  readonly userId: string
  readonly sig: string
  stored?: Uint8Array
}

export interface SeenRequest {
  readonly method: string
  readonly path: string
  readonly headers: Readonly<Record<string, string | string[] | undefined>>
  readonly body: Buffer
}

export interface Injected {
  readonly status: number
  readonly error: string
  readonly message: string
  readonly headers?: Readonly<Record<string, string>>
}

export type FakeStorage = "local" | "s3-post" | "s3-put"

export type FakeVersion = "1.11" | "1.13"

export interface FakeShare {
  readonly id: string
  readonly documentId: string
  published: boolean
}

const NO_CONTENT = Symbol("no content")

export const TEAM = { id: "7d0c1a52-4f7a-4c1e-9d0a-0000000000aa", name: "Acme" }

export const ANN: FakeUser = {
  id: "1b9f6d0e-8c7a-4b5e-9f00-0000000000a1",
  name: "Ann",
  email: "ann@example.com",
}

export const BOB: FakeUser = {
  id: "1b9f6d0e-8c7a-4b5e-9f00-0000000000b2",
  name: "Bob",
  email: "bob@example.com",
}

export const ANN_KEY = `ol_api_${"ann".padEnd(38, "0")}`
export const BOB_KEY = `ol_api_${"bob".padEnd(38, "0")}`

const READ_METHODS = [
  "config",
  "list",
  "info",
  "search",
  "documents",
  "drafts",
  "viewed",
  "export",
  "redirect",
  "get",
  "memberships",
  "group_memberships",
]

function canAccess(scopes: readonly string[] | null, method: string): boolean {
  if (scopes === null) return true
  const [namespace = "", name = ""] = method.split(".")
  return scopes.some((scope) => {
    if (scope === "*") return true
    const route = /^\/api\/(\*|\w+)\.(\*|\w+)$/.exec(scope)
    if (route !== null) {
      return (route[1] === "*" || route[1] === namespace) && (route[2] === "*" || route[2] === name)
    }
    const [space, level] = scope.includes(":") ? scope.split(":") : ["*", scope]
    if (space !== "*" && space !== namespace) return false
    if (level === "write") return true
    if (level === "read") return READ_METHODS.includes(name)
    if (level === "create") return name === "create"
    return false
  })
}

class Refusal extends Error {
  constructor(
    readonly status: number,
    readonly error: string,
    message: string,
  ) {
    super(message)
  }
}

class Redirect {
  constructor(readonly location: string) {}
}

const notFound = () => new Refusal(404, "not_found", "Resource not found")
const forbidden = () => new Refusal(403, "authorization_error", "Authorization error")
const invalid = (message: string) => new Refusal(400, "validation_error", message)

let serial = 0
const nextId = () => {
  serial += 1
  return `00000000-0000-4000-8000-${serial.toString(16).padStart(12, "0")}`
}
const nextUrlId = () => {
  serial += 1
  return `u${serial.toString(36).padStart(9, "0")}`
}

const slug = (title: string) =>
  title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "untitled"

type Body = Record<string, unknown>

const text = (value: unknown) => (typeof value === "string" ? value : undefined)

export function proseMirrorOf(source: string): unknown {
  const inline = (line: string) => {
    const nodes: unknown[] = []
    const pattern = /@\[([^\]]*)\]\(mention:\/\/[^/)]+\/user\/([^)]+)\)/g
    let at = 0
    for (const match of line.matchAll(pattern)) {
      if (match.index > at) nodes.push({ type: "text", text: line.slice(at, match.index) })
      nodes.push({
        type: "mention",
        attrs: { type: "user", label: match[1], modelId: match[2], id: nextId() },
      })
      at = match.index + match[0].length
    }
    if (at < line.length) nodes.push({ type: "text", text: line.slice(at) })
    return nodes
  }
  return {
    type: "doc",
    content: source.split("\n\n").map((paragraph) => ({
      type: "paragraph",
      content: paragraph
        .split("\n")
        .flatMap((line, index) => [
          ...(index === 0 ? [] : [{ type: "hard_break" }]),
          ...inline(line),
        ]),
    })),
  }
}

export function createFakeOutline(
  options: { readonly storage?: FakeStorage; readonly version?: FakeVersion } = {},
) {
  const version = options.version ?? "1.13"
  let clock = Date.parse("2026-11-01T00:00:00.000Z")
  const now = () => {
    clock += 1000
    return new Date(clock).toISOString()
  }
  const users = new Map<string, FakeUser>([
    [ANN.id, ANN],
    [BOB.id, BOB],
  ])
  const keys = new Map<string, FakeKey>([
    [ANN_KEY, { user: ANN.id, scopes: null }],
    [BOB_KEY, { user: BOB.id, scopes: null }],
  ])
  const collections = new Map<string, FakeCollection>()
  const documents = new Map<string, FakeDocument>()
  const memberships: { documentId: string; userId: string }[] = []
  const groupMemberships: { documentId: string; groupId: string }[] = []
  const comments = new Map<string, FakeComment>()
  const attachments = new Map<string, FakeAttachment>()
  const shares: FakeShare[] = []
  const fetched: string[] = []
  const seen: SeenRequest[] = []
  const failures = new Map<string, Injected>()
  const state = { storage: options.storage ?? ("local" as FakeStorage), maxUploadSize: 1_000_000 }
  let origin = ""

  const presentUser = (id: string) => {
    const user = users.get(id)
    return user === undefined ? null : { id: user.id, name: user.name, avatarUrl: null }
  }

  const presentDocument = (document: FakeDocument) => {
    const url = `/doc/${slug(document.title)}-${document.urlId}`
    const collection =
      document.collectionId === null ? undefined : collections.get(document.collectionId)
    return {
      id: document.id,
      url,
      ...(version === "1.11" ? {} : { path: url }),
      urlId: document.urlId,
      title: document.title,
      text: document.text,
      icon: null,
      color: null,
      tasks: { completed: 0, total: 0 },
      createdAt: document.createdAt,
      createdBy: presentUser(document.createdById),
      updatedAt: document.updatedAt,
      updatedBy: presentUser(document.updatedById),
      publishedAt: document.publishedAt,
      archivedAt: document.archivedAt,
      deprecatedReason: null,
      deletedAt: document.deletedAt,
      collaboratorIds: [document.createdById],
      revision: document.revision,
      fullWidth: false,
      collectionId: document.collectionId,
      ...(version === "1.11"
        ? {}
        : { ownerId: collection === undefined ? null : collection.ownerId }),
      parentDocumentId: document.parentDocumentId,
      templateId: null,
      isCollectionDeleted: false,
    }
  }

  const presentCollection = (collection: FakeCollection) => ({
    id: collection.id,
    url: `/collection/${slug(collection.name)}-${collection.urlId}`,
    urlId: collection.urlId,
    name: collection.name,
    description: collection.description,
    sort: { field: "index", direction: "asc" },
    icon: null,
    color: null,
    createdAt: "2026-10-01T00:00:00.000Z",
    updatedAt: "2026-10-01T00:00:00.000Z",
    index: "a",
    sharing: true,
    commenting: true,
    permission: collection.permission,
    ...(version === "1.11" ? {} : { ownerId: collection.ownerId }),
    deletedAt: null,
    archivedAt: null,
  })

  const presentComment = (comment: FakeComment) => ({
    id: comment.id,
    data: comment.data,
    documentId: comment.documentId,
    parentCommentId: comment.parentCommentId,
    createdBy: presentUser(comment.createdById),
    createdById: comment.createdById,
    resolvedAt: comment.resolvedAt,
    resolvedBy: null,
    resolvedById: null,
    createdAt: comment.createdAt,
    updatedAt: comment.updatedAt,
    reactions: [],
  })

  const readsCollection = (user: string, collection: FakeCollection) =>
    collection.ownerId !== null
      ? collection.ownerId === user
      : collection.permission !== null || collection.members.includes(user)

  const readsDocument = (user: string, document: FakeDocument) => {
    if (document.createdById === user) return true
    if (memberships.some((entry) => entry.documentId === document.id && entry.userId === user))
      return true
    const collection =
      document.collectionId === null ? undefined : collections.get(document.collectionId)
    return collection !== undefined && readsCollection(user, collection)
  }

  const findDocument = (id: unknown) => {
    const wanted = text(id)
    if (wanted === undefined) throw invalid("id: Required")
    const found = [...documents.values()].find(
      (document) =>
        document.id === wanted ||
        document.urlId === wanted ||
        wanted.endsWith(`-${document.urlId}`),
    )
    if (found === undefined) throw notFound()
    return found
  }

  const readable = (user: string, id: unknown) => {
    const document = findDocument(id)
    if (!readsDocument(user, document)) throw forbidden()
    return document
  }

  const findCollection = (user: string, id: unknown) => {
    const collection = [...collections.values()].find(
      (entry) => entry.id === id || entry.urlId === id,
    )
    if (collection === undefined) throw notFound()
    if (!readsCollection(user, collection)) throw forbidden()
    return collection
  }

  const page = <T>(items: readonly T[], body: Body, method: string) => {
    const limit = typeof body.limit === "number" ? body.limit : 25
    const offset = typeof body.offset === "number" ? body.offset : 0
    if (limit > 100) throw invalid("Pagination limit is too large (max 100)")
    return {
      items: items.slice(offset, offset + limit),
      pagination: {
        limit,
        offset,
        nextPath: `/api/${method}?limit=${limit}&offset=${offset + limit}`,
        total: items.length,
      },
    }
  }

  const statuses = (body: Body) =>
    Array.isArray(body.statusFilter) ? (body.statusFilter as string[]) : []

  const listed = (user: string, document: FakeDocument, wanted: readonly string[]) => {
    if (document.deletedAt !== null || !readsDocument(user, document)) return false
    if (document.archivedAt !== null) return wanted.includes("archived")
    if (document.publishedAt === null)
      return wanted.includes("draft") && document.createdById === user
    return wanted.length === 0 || wanted.includes("published")
  }

  const touch = (document: FakeDocument, user: string) => {
    document.updatedAt = now()
    document.updatedById = user
  }

  const routes: Record<string, (user: string, body: Body) => unknown | typeof NO_CONTENT> = {
    "auth.info": (user) => {
      const me = users.get(user)
      return {
        data: {
          user: { ...me, avatarUrl: null, role: "member", isSuspended: false },
          team: { id: TEAM.id, name: TEAM.name, url: origin },
          groups: [],
          groupUsers: [],
          availableTeams: [],
        },
        policies: [],
      }
    },
    "documents.info": (user, body) => ({ data: presentDocument(readable(user, body.id)) }),
    "documents.list": (user, body) => {
      const wanted = statuses(body)
      const found = [...documents.values()].filter(
        (document) =>
          listed(user, document, wanted) &&
          (body.collectionId === undefined || document.collectionId === body.collectionId) &&
          (body.parentDocumentId === undefined ||
            document.parentDocumentId === body.parentDocumentId),
      )
      const { items, pagination } = page(found, body, "documents.list")
      return { data: items.map(presentDocument), pagination }
    },
    "documents.drafts": (user, body) => {
      const found = [...documents.values()].filter(
        (document) =>
          document.createdById === user &&
          document.publishedAt === null &&
          document.deletedAt === null &&
          (body.collectionId === undefined || document.collectionId === body.collectionId),
      )
      const { items, pagination } = page(found, body, "documents.drafts")
      return { data: items.map(presentDocument), pagination }
    },
    "documents.search": (user, body) => {
      const query = (text(body.query) ?? "").toLowerCase()
      const wanted = statuses(body)
      const found = [...documents.values()].filter(
        (document) =>
          listed(user, document, wanted.length === 0 ? ["published", "draft"] : wanted) &&
          (body.collectionId === undefined || document.collectionId === body.collectionId) &&
          `${document.title}\n${document.text}`.toLowerCase().includes(query),
      )
      const { items, pagination } = page(found, body, "documents.search")
      return {
        data: items.map((document) => {
          const at = document.text.toLowerCase().indexOf(query)
          const context =
            at < 0
              ? document.text.slice(0, 40)
              : `${document.text.slice(Math.max(0, at - 10), at)}<b>${document.text.slice(at, at + query.length)}</b>${document.text.slice(at + query.length, at + query.length + 20)}`
          return { ranking: 0.5, context, document: presentDocument(document) }
        }),
        pagination,
      }
    },
    "documents.create": (user, body) => {
      const parent =
        body.parentDocumentId === undefined || body.parentDocumentId === null
          ? undefined
          : readable(user, body.parentDocumentId)
      if (parent !== undefined && parent.publishedAt === null) throw forbidden()
      const collectionId =
        parent?.collectionId ??
        (typeof body.collectionId === "string" ? findCollection(user, body.collectionId).id : null)
      if (body.publish === true && collectionId === null) {
        throw invalid("collectionId or parentDocumentId is required to publish")
      }
      const given = text(body.text) ?? ""
      for (const image of given.matchAll(/!\[[^\]]*\]\((https?:\/\/[^)\s]+)/g)) {
        if (image[1] !== undefined) fetched.push(image[1])
      }
      const created = now()
      const document: FakeDocument = {
        id: nextId(),
        urlId: nextUrlId(),
        title: text(body.title) ?? "",
        text: given,
        revision: 1,
        createdById: user,
        updatedById: user,
        collectionId,
        parentDocumentId: parent?.id ?? null,
        publishedAt: body.publish === true ? created : null,
        archivedAt: null,
        deletedAt: null,
        createdAt: created,
        updatedAt: created,
      }
      documents.set(document.id, document)
      return { data: presentDocument(document) }
    },
    "documents.update": (user, body) => {
      const document = readable(user, body.id)
      if (typeof body.lastRevision === "number" && body.lastRevision !== document.revision) {
        throw new Refusal(409, "document_conflict", "The document was changed by someone else")
      }
      const mode = text(body.editMode) ?? "replace"
      const given = text(body.text)
      if (given !== undefined) {
        if (mode === "replace") document.text = given
        if (mode === "append") document.text = `${document.text}\n\n${given}`
        if (mode === "prepend") document.text = `${given}\n\n${document.text}`
        if (mode === "patch") {
          const find = text(body.findText)
          if (find === undefined) throw invalid("findText: Required for patch")
          if (!document.text.includes(find)) throw invalid("findText was not found in the document")
          document.text = document.text.replace(find, given)
        }
      }
      const title = text(body.title)
      if (title !== undefined) document.title = title
      if (given !== undefined || title !== undefined) document.revision += 1
      if (body.publish === true && document.publishedAt === null) {
        const collectionId = document.collectionId ?? text(body.collectionId)
        if (collectionId === undefined) {
          throw invalid("collectionId is required to publish a draft without collection")
        }
        document.collectionId = findCollection(user, collectionId).id
        document.publishedAt = now()
      }
      touch(document, user)
      return { data: presentDocument(document) }
    },
    "documents.move": (user, body) => {
      const document = readable(user, body.id)
      let collectionId: string
      if (typeof body.parentDocumentId === "string") {
        const parent = readable(user, body.parentDocumentId)
        if (parent.publishedAt === null) {
          throw new Refusal(400, "invalid_request", "Cannot move document inside a draft")
        }
        if (parent.collectionId === null) throw forbidden()
        collectionId = parent.collectionId
        document.parentDocumentId = parent.id
      } else if (typeof body.collectionId === "string") {
        collectionId = findCollection(user, body.collectionId).id
        document.parentDocumentId = null
      } else {
        throw new Refusal(400, "invalid_request", "collectionId is required to move a document")
      }
      const children =
        collectionId === document.collectionId
          ? []
          : [...documents.values()].filter((child) => child.parentDocumentId === document.id)
      for (const child of children) child.collectionId = collectionId
      document.collectionId = collectionId
      if (collections.get(collectionId)?.ownerId !== null && document.publishedAt === null) {
        document.publishedAt = now()
      }
      touch(document, user)
      return {
        data: { documents: [...children, document].map(presentDocument), collections: [] },
      }
    },
    "documents.archive": (user, body) => {
      const document = readable(user, body.id)
      if (document.publishedAt === null) throw forbidden()
      document.archivedAt = now()
      return { data: presentDocument(document) }
    },
    "documents.restore": (user, body) => {
      const document = readable(user, body.id)
      if (document.archivedAt === null && document.deletedAt === null) {
        throw invalid("revisionId: Required")
      }
      const destination = text(body.collectionId) ?? document.collectionId
      if (destination === null || !collections.has(destination)) {
        throw invalid("Unable to restore, the collection may have been deleted or archived")
      }
      document.archivedAt = null
      document.deletedAt = null
      document.collectionId = destination
      return { data: presentDocument(document) }
    },
    "documents.delete": (user, body) => {
      const document = readable(user, body.id)
      document.deletedAt = now()
      return { success: true }
    },
    "documents.memberships": (user, body) => {
      const document = readable(user, body.id)
      const found = memberships.filter((entry) => entry.documentId === document.id)
      const { items, pagination } = page(found, body, "documents.memberships")
      return {
        data: {
          memberships: items.map((entry, index) => ({
            id: `m-${index}`,
            userId: entry.userId,
            documentId: entry.documentId,
            permission: "read_write",
            createdById: user,
            sourceId: null,
            index: null,
          })),
          users: items.map((entry) => presentUser(entry.userId)),
        },
        pagination,
      }
    },
    "documents.group_memberships": (user, body) => {
      const document = readable(user, body.id)
      const found = groupMemberships.filter((entry) => entry.documentId === document.id)
      const { items, pagination } = page(found, body, "documents.group_memberships")
      return {
        data: {
          groupMemberships: items.map((entry, index) => ({
            id: `g-${index}`,
            groupId: entry.groupId,
            documentId: entry.documentId,
            permission: "read",
          })),
          groups: items.map((entry) => ({ id: entry.groupId, name: "Group" })),
        },
        pagination,
      }
    },
    "shares.info": (user, body) => {
      const document = readable(user, body.documentId)
      const found = shares.filter((share) => share.documentId === document.id)
      if (found.length === 0) return NO_CONTENT
      return {
        data: {
          shares: found.map((share) => ({
            id: share.id,
            documentId: share.documentId,
            published: share.published,
            includeChildDocuments: false,
            url: `${origin}/s/${share.id}`,
          })),
        },
      }
    },
    "collections.list": (user, body) => {
      const found = [...collections.values()].filter((entry) => readsCollection(user, entry))
      const { items, pagination } = page(found, body, "collections.list")
      return { data: items.map(presentCollection), pagination }
    },
    "collections.info": (user, body) => ({
      data: presentCollection(findCollection(user, body.id)),
    }),
    "comments.list": (user, body) => {
      const document = readable(user, body.documentId)
      const wanted = statuses(body)
      const found = [...comments.values()].filter(
        (comment) =>
          comment.documentId === document.id &&
          (body.parentCommentId === undefined ||
            comment.parentCommentId === body.parentCommentId) &&
          (wanted.length === 0 ||
            wanted.includes(comment.resolvedAt === null ? "unresolved" : "resolved")),
      )
      const { items, pagination } = page(found, body, "comments.list")
      return { data: items.map(presentComment), pagination }
    },
    "comments.info": (user, body) => {
      const comment = comments.get(text(body.id) ?? "")
      if (comment === undefined) throw notFound()
      readable(user, comment.documentId)
      return { data: presentComment(comment) }
    },
    "comments.create": (user, body) => {
      const document = readable(user, body.documentId)
      const created = now()
      const comment: FakeComment = {
        id: nextId(),
        documentId: document.id,
        parentCommentId: text(body.parentCommentId) ?? null,
        data: proseMirrorOf(text(body.text) ?? ""),
        createdById: user,
        createdAt: created,
        updatedAt: created,
        resolvedAt: null,
      }
      comments.set(comment.id, comment)
      return { data: presentComment(comment) }
    },
    "comments.update": (user, body) => {
      const comment = comments.get(text(body.id) ?? "")
      if (comment === undefined) throw notFound()
      if (comment.createdById !== user) throw forbidden()
      comment.data = proseMirrorOf(text(body.text) ?? "")
      comment.updatedAt = now()
      return { data: presentComment(comment) }
    },
    "comments.delete": (user, body) => {
      const comment = comments.get(text(body.id) ?? "")
      if (comment === undefined) throw notFound()
      if (comment.createdById !== user) throw forbidden()
      comments.delete(comment.id)
      return { success: true }
    },
    "attachments.create": (user, body) => {
      const size = typeof body.size === "number" ? body.size : -1
      const name = text(body.name)
      if (name === undefined || size < 0) throw invalid("name: Required")
      if (size > state.maxUploadSize) {
        throw invalid("Sorry, this file is too large – the maximum size is 1 MB")
      }
      if (typeof body.documentId === "string") readable(user, body.documentId)
      const id = nextId()
      const contentType = text(body.contentType) ?? "application/octet-stream"
      const attachment: FakeAttachment = {
        id,
        key: `uploads/${user}/${id}/${name}`,
        name,
        size,
        contentType,
        documentId: text(body.documentId) ?? null,
        userId: user,
        sig: `sig-${id}`,
      }
      attachments.set(id, attachment)
      const presented = {
        id,
        name,
        size,
        contentType,
        documentId: attachment.documentId,
        url: `/api/attachments.redirect?id=${id}`,
      }
      switch (state.storage) {
        case "local":
          return {
            data: {
              mode: "post",
              uploadUrl: "/api/files.create",
              form: {
                "Cache-Control": "max-age=31557600",
                "Content-Type": contentType,
                key: attachment.key,
                acl: "private",
                maxUploadSize: String(state.maxUploadSize),
                contentType,
                sig: attachment.sig,
                _csrf: "",
              },
              attachment: presented,
            },
          }
        case "s3-post":
          return {
            data: {
              mode: "post",
              uploadUrl: `${origin}/s3/bucket`,
              form: {
                "Cache-Control": "max-age=31557600",
                "Content-Type": contentType,
                key: attachment.key,
                Policy: "policy",
                "X-Amz-Signature": attachment.sig,
              },
              attachment: presented,
            },
          }
        case "s3-put":
          return {
            data: {
              mode: "put",
              url: `${origin}/s3/put/${encodeURIComponent(attachment.key)}?X-Amz-Signature=${attachment.sig}`,
              headers: {
                "Content-Type": contentType,
                "Content-Length": String(size),
                "Content-Disposition": `attachment; filename="${name}"`,
                "Cache-Control": "max-age=31557600",
              },
              attachment: presented,
            },
          }
      }
    },
    "attachments.redirect": (_user, body) => {
      const id = text(body.id)
      if (id === undefined) throw invalid("id: Required")
      const attachment = attachments.get(id)
      if (attachment === undefined) throw notFound()
      return new Redirect(
        state.storage === "local"
          ? `/api/files.get?key=${encodeURIComponent(attachment.key)}`
          : `${origin}/s3/get/${attachment.key}?X-Amz-Signature=${attachment.sig}`,
      )
    },
  }

  const send = (
    response: ServerResponse,
    status: number,
    value: unknown,
    headers: Readonly<Record<string, string>> = {},
  ) => {
    const body =
      typeof value === "object" && value !== null && !Array.isArray(value)
        ? { ...value, status, ok: status < 400 }
        : value
    response.writeHead(status, { "content-type": "application/json", ...headers })
    response.end(JSON.stringify(body))
  }

  const refuse = (response: ServerResponse, refusal: Injected) =>
    send(
      response,
      refusal.status,
      { ok: false, error: refusal.error, status: refusal.status, message: refusal.message },
      refusal.headers,
    )

  const sendFile = (response: ServerResponse, attachment: FakeAttachment) => {
    const data = attachment.stored ?? new Uint8Array()
    response.writeHead(200, {
      "content-type": attachment.contentType,
      "content-length": String(data.byteLength),
    })
    response.end(data)
  }

  const formOf = async (request: IncomingMessage, body: Buffer) =>
    new Request("http://fake.test/", {
      method: "POST",
      headers: { "content-type": String(request.headers["content-type"] ?? "") },
      body: new Uint8Array(body),
    }).formData()

  const upload = async (request: IncomingMessage, response: ServerResponse, body: Buffer) => {
    const form = await formOf(request, body)
    const names = [...form.keys()]
    const key = form.get("key")
    const attachment = [...attachments.values()].find((entry) => entry.key === key)
    const signature = form.get("sig") ?? form.get("X-Amz-Signature")
    if (attachment === undefined || signature !== attachment.sig) {
      refuse(response, { status: 403, error: "authorization_error", message: "Invalid signature" })
      return
    }
    if (names.at(-1) !== "file") {
      refuse(response, { status: 400, error: "invalid_request", message: "file must come last" })
      return
    }
    const file = form.get("file")
    if (!(file instanceof Blob)) {
      refuse(response, { status: 400, error: "invalid_request", message: "no file" })
      return
    }
    const data = new Uint8Array(await file.arrayBuffer())
    if (data.byteLength > attachment.size) {
      refuse(response, { status: 400, error: "invalid_request", message: "file is too large" })
      return
    }
    attachment.stored = data
    if (request.url?.startsWith("/s3/")) {
      response.writeHead(204)
      response.end()
      return
    }
    send(response, 200, { success: true })
  }

  const put = async (request: IncomingMessage, response: ServerResponse, body: Buffer) => {
    const url = new URL(request.url ?? "/", "http://fake.test")
    const key = decodeURIComponent(url.pathname.slice("/s3/put/".length))
    const attachment = [...attachments.values()].find((entry) => entry.key === key)
    if (
      attachment === undefined ||
      url.searchParams.get("X-Amz-Signature") !== attachment.sig ||
      request.headers["content-type"] !== attachment.contentType ||
      Number(request.headers["content-length"]) !== body.byteLength
    ) {
      response.writeHead(403)
      response.end("SignatureDoesNotMatch")
      return
    }
    attachment.stored = new Uint8Array(body)
    response.writeHead(200)
    response.end()
  }

  const handle = async (request: IncomingMessage, response: ServerResponse, body: Buffer) => {
    const url = new URL(request.url ?? "/", "http://fake.test")
    if (url.pathname.startsWith("/moved/")) {
      response.writeHead(301, { location: `https://wiki.example.com${url.pathname.slice(6)}` })
      response.end()
      return
    }
    if (url.pathname.startsWith("/not-outline/")) {
      response.writeHead(404, { "content-type": "text/html" })
      response.end("<html><body>Not Found</body></html>")
      return
    }
    if (url.pathname.startsWith("/s3/put/") && request.method === "PUT") {
      await put(request, response, body)
      return
    }
    if (url.pathname === "/api/files.get" && request.method === "GET") {
      const key = url.searchParams.get("key") ?? ""
      const attachment = [...attachments.values()].find((entry) => entry.key === key)
      if (attachment?.stored === undefined) {
        response.writeHead(404)
        response.end()
        return
      }
      sendFile(response, attachment)
      return
    }
    if (url.pathname.startsWith("/s3/get/") && request.method === "GET") {
      const key = url.pathname.slice("/s3/get/".length)
      const attachment = [...attachments.values()].find((entry) => entry.key === key)
      if (
        attachment?.stored === undefined ||
        url.searchParams.get("X-Amz-Signature") !== attachment.sig
      ) {
        response.writeHead(403)
        response.end("SignatureDoesNotMatch")
        return
      }
      sendFile(response, attachment)
      return
    }
    if (url.pathname === "/s3/bucket" || url.pathname === "/api/files.create") {
      if (url.pathname === "/api/files.create" && request.headers.authorization !== undefined) {
        const key = keys.get(request.headers.authorization.replace(/^Bearer /, ""))
        if (key === undefined || !canAccess(key.scopes, "files.create")) {
          refuse(response, {
            status: 403,
            error: "authorization_error",
            message: "API key does not have access to this resource",
          })
          return
        }
      }
      await upload(request, response, body)
      return
    }
    const method = url.pathname.startsWith("/api/") ? url.pathname.slice(5) : ""
    const route = routes[method]
    if (request.method !== "POST" || route === undefined) {
      send(response, 404, { ok: false, error: "not_found", message: "Endpoint not found" })
      return
    }
    const bearer = /^Bearer (.+)$/i.exec(request.headers.authorization ?? "")?.[1]
    if (bearer === undefined) {
      refuse(response, {
        status: 401,
        error: "authentication_required",
        message: "Authentication required",
        headers: { "www-authenticate": "Bearer" },
      })
      return
    }
    const key = keys.get(bearer)
    if (key === undefined) {
      refuse(response, {
        status: 401,
        error: "authentication_required",
        message: "Invalid API key",
        headers: { "www-authenticate": "Bearer" },
      })
      return
    }
    if (!canAccess(key.scopes, method)) {
      refuse(response, {
        status: 403,
        error: "authorization_error",
        message: "API key does not have access to this resource",
      })
      return
    }
    const injected = failures.get(method)
    if (injected !== undefined) {
      failures.delete(method)
      refuse(response, injected)
      return
    }
    const parsed = body.byteLength === 0 ? {} : (JSON.parse(body.toString("utf8")) as Body)
    try {
      const answer = route(key.user, parsed)
      if (answer instanceof Redirect) {
        response.writeHead(302, { location: answer.location })
        response.end()
        return
      }
      if (answer === NO_CONTENT) {
        response.writeHead(204)
        response.end()
        return
      }
      send(response, 200, answer)
    } catch (error) {
      if (!(error instanceof Refusal)) throw error
      refuse(response, { status: error.status, error: error.error, message: error.message })
    }
  }

  const server = createServer((request, response) => {
    const chunks: Buffer[] = []
    request.on("data", (chunk: Buffer) => chunks.push(chunk))
    request.on("end", () => {
      const body = Buffer.concat(chunks)
      seen.push({
        method: request.method ?? "",
        path: request.url ?? "",
        headers: request.headers,
        body,
      })
      handle(request, response, body).catch((error: unknown) => {
        response.writeHead(500, { "content-type": "text/plain" })
        response.end(String(error))
      })
    })
  })

  const addCollection = (collection: Partial<FakeCollection> & { readonly name: string }) => {
    const created: FakeCollection = {
      id: nextId(),
      urlId: nextUrlId(),
      description: "",
      permission: "read_write",
      ownerId: null,
      members: [],
      ...collection,
    }
    collections.set(created.id, created)
    return created
  }

  const addDocument = (
    document: Partial<FakeDocument> & { readonly title: string; readonly createdById: string },
  ) => {
    const created = now()
    const added: FakeDocument = {
      id: nextId(),
      urlId: nextUrlId(),
      text: "",
      revision: 1,
      updatedById: document.createdById,
      collectionId: null,
      parentDocumentId: null,
      publishedAt: null,
      archivedAt: null,
      deletedAt: null,
      createdAt: created,
      updatedAt: created,
      ...document,
    }
    documents.set(added.id, added)
    return added
  }

  return {
    users,
    keys,
    collections,
    documents,
    memberships,
    groupMemberships,
    comments,
    attachments,
    shares,
    fetched,
    seen,
    state,
    get url() {
      return origin
    },
    addCollection,
    addDocument,
    addComment(comment: { documentId: string; text: string; createdById: string }) {
      const created = now()
      const added: FakeComment = {
        id: nextId(),
        documentId: comment.documentId,
        parentCommentId: null,
        data: proseMirrorOf(comment.text),
        createdById: comment.createdById,
        createdAt: created,
        updatedAt: created,
        resolvedAt: null,
      }
      comments.set(added.id, added)
      return added
    },
    edit(documentId: string, change: string, by = BOB.id) {
      const document = documents.get(documentId)
      if (document === undefined) throw new Error(`no document ${documentId}`)
      document.text = `${document.text}\n\n${change}`
      document.revision += 1
      touch(document, by)
    },
    fail(method: string, injected: Injected) {
      failures.set(method, injected)
    },
    calls: (method: string) => seen.filter((request) => request.path === `/api/${method}`),
    bodyOf(method: string, index = -1): Body {
      const call = seen.filter((request) => request.path === `/api/${method}`).at(index)
      if (call === undefined) throw new Error(`${method} was not called`)
      return JSON.parse(call.body.toString("utf8")) as Body
    },
    async listen(): Promise<string> {
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
      origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
      return origin
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
}

export type FakeOutline = ReturnType<typeof createFakeOutline>
