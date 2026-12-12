import type { ConnectorJson } from "@loutres/dsh-bot-core"
import type { z } from "zod"
import {
  AttachmentUploadSchema,
  AuthInfoSchema,
  CollectionSchema,
  CommentSchema,
  DocumentSchema,
  GroupMembershipsSchema,
  MembershipsSchema,
  MovedSchema,
  type OutlineAttachmentUpload,
  type OutlineAuthInfo,
  type OutlineCollection,
  type OutlineComment,
  type OutlineDocument,
  type OutlinePagination,
  type OutlineSearchHit,
  PaginationSchema,
  SearchHitSchema,
  SharesSchema,
} from "./answers"
import type { OutlineAnswer, OutlineApi, OutlineBody, OutlineMethod, OutlineReply } from "./api"
import { OutlineError } from "./failure"

export interface PageRequest {
  readonly limit: number
  readonly offset: number
}

export interface OutlinePage<T> {
  readonly items: readonly T[]
  readonly pagination: OutlinePagination
}

export type DocumentStatus = "published" | "draft" | "archived"

export interface SearchRequest extends PageRequest {
  readonly query: string
  readonly collectionId?: string
  readonly status?: DocumentStatus
}

export type DocumentSort = "updatedAt" | "createdAt" | "publishedAt" | "index" | "title"

export interface ListRequest extends PageRequest {
  readonly collectionId?: string
  readonly parentDocumentId?: string
  readonly status?: DocumentStatus
  readonly sort?: DocumentSort
  readonly direction?: "ASC" | "DESC"
}

export interface DraftsRequest extends PageRequest {
  readonly collectionId?: string
}

export interface CreateRequest {
  readonly title: string
  readonly text?: string
  readonly collectionId?: string
  readonly parentDocumentId?: string
  readonly publish?: true
}

export type EditMode = "replace" | "append" | "prepend" | "patch"

export interface UpdateRequest {
  readonly id: string
  readonly title?: string
  readonly text?: string
  readonly editMode?: EditMode
  readonly findText?: string
  readonly publish?: true
  readonly collectionId?: string
  readonly lastRevision?: number
}

export interface MoveRequest {
  readonly id: string
  readonly collectionId?: string
  readonly parentDocumentId?: string
  readonly index?: number
}

export interface RestoreRequest {
  readonly id: string
  readonly collectionId?: string
}

export interface CommentsRequest extends PageRequest {
  readonly documentId: string
  readonly parentCommentId?: string
  readonly status?: "resolved" | "unresolved"
}

export interface CommentRequest {
  readonly documentId: string
  readonly text: string
  readonly parentCommentId?: string
}

export interface AttachmentRequest {
  readonly name: string
  readonly size: number
  readonly contentType: string
  readonly documentId?: string
}

export type CollectionLookup =
  | { readonly kind: "readable"; readonly collection: OutlineCollection }
  | { readonly kind: "unreadable"; readonly id: string }

export interface OutlineClient {
  authInfo(signal: AbortSignal): Promise<OutlineAuthInfo>
  document(id: string, signal: AbortSignal): Promise<OutlineDocument>
  search(request: SearchRequest, signal: AbortSignal): Promise<OutlinePage<OutlineSearchHit>>
  documents(request: ListRequest, signal: AbortSignal): Promise<OutlinePage<OutlineDocument>>
  drafts(request: DraftsRequest, signal: AbortSignal): Promise<OutlinePage<OutlineDocument>>
  memberUsers(documentId: string, signal: AbortSignal): Promise<readonly string[]>
  memberGroups(documentId: string, signal: AbortSignal): Promise<readonly string[]>
  publicShares(documentId: string, signal: AbortSignal): Promise<readonly string[]>
  createDocument(request: CreateRequest, signal: AbortSignal): Promise<OutlineDocument>
  updateDocument(request: UpdateRequest, signal: AbortSignal): Promise<OutlineDocument>
  moveDocument(request: MoveRequest, signal: AbortSignal): Promise<readonly OutlineDocument[]>
  archiveDocument(id: string, signal: AbortSignal): Promise<OutlineDocument>
  restoreDocument(request: RestoreRequest, signal: AbortSignal): Promise<OutlineDocument>
  deleteDocument(id: string, signal: AbortSignal): Promise<void>
  collections(request: PageRequest, signal: AbortSignal): Promise<OutlinePage<OutlineCollection>>
  collection(id: string, signal: AbortSignal): Promise<OutlineCollection>
  lookCollection(id: string, signal: AbortSignal): Promise<CollectionLookup>
  comments(request: CommentsRequest, signal: AbortSignal): Promise<OutlinePage<OutlineComment>>
  comment(id: string, signal: AbortSignal): Promise<OutlineComment>
  createComment(request: CommentRequest, signal: AbortSignal): Promise<OutlineComment>
  updateComment(id: string, text: string, signal: AbortSignal): Promise<OutlineComment>
  deleteComment(id: string, signal: AbortSignal): Promise<void>
  createAttachment(
    request: AttachmentRequest,
    signal: AbortSignal,
  ): Promise<OutlineAttachmentUpload>
  attachmentLocation(id: string, signal: AbortSignal): Promise<string>
}

const MEMBERSHIPS_PAGE = 100

type Fields = { readonly [key: string]: ConnectorJson | undefined }

export function bodyOf(fields: Fields): OutlineBody {
  const body: Record<string, ConnectorJson> = {}
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) body[key] = value
  }
  return body
}

function parsed<S extends z.ZodType>(method: OutlineMethod, schema: S, value: unknown): z.infer<S> {
  const result = schema.safeParse(value)
  if (result.success) return result.data
  const [issue] = result.error.issues
  const where = issue === undefined || issue.path.length === 0 ? "" : `${issue.path.join(".")}: `
  throw new OutlineError({
    kind: "unexpected",
    method,
    problem: `${where}${issue?.message ?? "it does not match"}`,
  })
}

function unreadable(error: OutlineError): boolean {
  const { failure } = error
  switch (failure.kind) {
    case "denied":
      return true
    case "failed":
      return failure.status === 404
    case "rejected":
    case "conflict":
    case "limited":
    case "redirected":
    case "unreadable":
    case "too-large":
    case "unexpected":
      return false
  }
}

function answerOf(method: OutlineMethod, reply: OutlineReply): OutlineAnswer {
  switch (reply.kind) {
    case "answer":
      return reply.answer
    case "no-content":
      throw new OutlineError({ kind: "unexpected", method, problem: "it has no content" })
  }
}

export function createOutlineClient(api: OutlineApi): OutlineClient {
  const answer = async (method: OutlineMethod, body: OutlineBody, signal: AbortSignal) =>
    answerOf(method, await api.call(method, body, signal))

  const data = async <S extends z.ZodType>(
    method: OutlineMethod,
    schema: S,
    body: OutlineBody,
    signal: AbortSignal,
  ): Promise<z.infer<S>> => parsed(method, schema, (await answer(method, body, signal)).data)

  const pageOf = async <S extends z.ZodType>(
    method: OutlineMethod,
    schema: S,
    body: OutlineBody,
    signal: AbortSignal,
  ): Promise<OutlinePage<z.infer<S>>> => {
    const page = await answer(method, body, signal)
    return {
      items: parsed(method, schema.array(), page.data),
      pagination: parsed(method, PaginationSchema, page.pagination),
    }
  }

  const done = async (method: OutlineMethod, body: OutlineBody, signal: AbortSignal) => {
    if ((await answer(method, body, signal)).success !== true) {
      throw new OutlineError({ kind: "unexpected", method, problem: "it does not say success" })
    }
  }

  const statusFilter = (status: DocumentStatus | "resolved" | "unresolved" | undefined) =>
    status === undefined ? undefined : [status]

  return {
    authInfo: (signal) => data("auth.info", AuthInfoSchema, {}, signal),
    document: (id, signal) => data("documents.info", DocumentSchema, { id }, signal),
    search: (request, signal) =>
      pageOf(
        "documents.search",
        SearchHitSchema,
        bodyOf({
          query: request.query,
          collectionId: request.collectionId,
          statusFilter: statusFilter(request.status),
          limit: request.limit,
          offset: request.offset,
        }),
        signal,
      ),
    documents: (request, signal) =>
      pageOf(
        "documents.list",
        DocumentSchema,
        bodyOf({
          collectionId: request.collectionId,
          parentDocumentId: request.parentDocumentId,
          statusFilter: statusFilter(request.status),
          sort: request.sort,
          direction: request.direction,
          limit: request.limit,
          offset: request.offset,
        }),
        signal,
      ),
    drafts: (request, signal) =>
      pageOf(
        "documents.drafts",
        DocumentSchema,
        bodyOf({
          collectionId: request.collectionId,
          limit: request.limit,
          offset: request.offset,
        }),
        signal,
      ),
    async memberUsers(documentId, signal) {
      const answer = await data(
        "documents.memberships",
        MembershipsSchema,
        { id: documentId, limit: MEMBERSHIPS_PAGE, offset: 0 },
        signal,
      )
      return answer.memberships.map((membership) => membership.userId)
    },
    async memberGroups(documentId, signal) {
      const answer = await data(
        "documents.group_memberships",
        GroupMembershipsSchema,
        { id: documentId, limit: MEMBERSHIPS_PAGE, offset: 0 },
        signal,
      )
      return answer.groupMemberships.map((membership) => membership.groupId)
    },
    async publicShares(documentId, signal) {
      const reply = await api.call("shares.info", { documentId }, signal)
      switch (reply.kind) {
        case "no-content":
          return []
        case "answer":
          return parsed("shares.info", SharesSchema, reply.answer.data)
            .shares.filter((share) => share.published)
            .map((share) => share.id)
      }
    },
    createDocument: (request, signal) =>
      data(
        "documents.create",
        DocumentSchema,
        bodyOf({
          title: request.title,
          text: request.text,
          collectionId: request.collectionId,
          parentDocumentId: request.parentDocumentId,
          publish: request.publish,
        }),
        signal,
      ),
    updateDocument: (request, signal) =>
      data(
        "documents.update",
        DocumentSchema,
        bodyOf({
          id: request.id,
          title: request.title,
          text: request.text,
          editMode: request.editMode,
          findText: request.findText,
          publish: request.publish,
          collectionId: request.collectionId,
          lastRevision: request.lastRevision,
        }),
        signal,
      ),
    async moveDocument(request, signal) {
      const answer = await data(
        "documents.move",
        MovedSchema,
        bodyOf({
          id: request.id,
          collectionId: request.collectionId,
          parentDocumentId: request.parentDocumentId,
          index: request.index,
        }),
        signal,
      )
      return answer.documents
    },
    archiveDocument: (id, signal) => data("documents.archive", DocumentSchema, { id }, signal),
    restoreDocument: (request, signal) =>
      data(
        "documents.restore",
        DocumentSchema,
        bodyOf({ id: request.id, collectionId: request.collectionId }),
        signal,
      ),
    deleteDocument: (id, signal) => done("documents.delete", { id }, signal),
    collections: (request, signal) =>
      pageOf(
        "collections.list",
        CollectionSchema,
        { limit: request.limit, offset: request.offset },
        signal,
      ),
    collection: (id, signal) => data("collections.info", CollectionSchema, { id }, signal),
    async lookCollection(id, signal) {
      try {
        return {
          kind: "readable",
          collection: await data("collections.info", CollectionSchema, { id }, signal),
        }
      } catch (error) {
        if (error instanceof OutlineError && unreadable(error)) return { kind: "unreadable", id }
        throw error
      }
    },
    comments: (request, signal) =>
      pageOf(
        "comments.list",
        CommentSchema,
        bodyOf({
          documentId: request.documentId,
          parentCommentId: request.parentCommentId,
          statusFilter: statusFilter(request.status),
          includeAnchorText: true,
          limit: request.limit,
          offset: request.offset,
        }),
        signal,
      ),
    comment: (id, signal) =>
      data("comments.info", CommentSchema, { id, includeAnchorText: true }, signal),
    createComment: (request, signal) =>
      data(
        "comments.create",
        CommentSchema,
        bodyOf({
          documentId: request.documentId,
          text: request.text,
          parentCommentId: request.parentCommentId,
        }),
        signal,
      ),
    updateComment: (id, text, signal) =>
      data("comments.update", CommentSchema, { id, text }, signal),
    deleteComment: (id, signal) => done("comments.delete", { id }, signal),
    createAttachment: (request, signal) =>
      data(
        "attachments.create",
        AttachmentUploadSchema,
        bodyOf({
          name: request.name,
          size: request.size,
          contentType: request.contentType,
          documentId: request.documentId,
        }),
        signal,
      ),
    attachmentLocation: (id, signal) => api.redirect("attachments.redirect", { id }, signal),
  }
}
