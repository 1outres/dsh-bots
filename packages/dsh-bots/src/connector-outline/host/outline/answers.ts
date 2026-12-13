import { z } from "zod"

const UserRef = z.object({ id: z.string(), name: z.string() })

export const DocumentSchema = z.object({
  id: z.string(),
  url: z.string(),
  title: z.string(),
  text: z.string(),
  revision: z.number().int(),
  createdAt: z.string(),
  updatedAt: z.string(),
  publishedAt: z.string().nullable(),
  archivedAt: z.string().nullable(),
  deletedAt: z.string().nullable(),
  collectionId: z.string().nullable(),
  parentDocumentId: z.string().nullable(),
  ownerId: z.string().nullable().optional(),
  createdBy: UserRef.nullish(),
  updatedBy: UserRef.nullish(),
})

export type OutlineDocument = z.infer<typeof DocumentSchema>

export const CollectionSchema = z.object({
  id: z.string(),
  url: z.string(),
  name: z.string(),
  description: z.string().nullish(),
  permission: z.enum(["read", "read_write", "admin"]).nullable(),
  ownerId: z.string().nullable().optional(),
  archivedAt: z.string().nullish(),
  deletedAt: z.string().nullish(),
})

export type OutlineCollection = z.infer<typeof CollectionSchema>

export const CommentSchema = z.object({
  id: z.string(),
  documentId: z.string(),
  parentCommentId: z.string().nullable(),
  data: z.unknown(),
  createdBy: UserRef.nullish(),
  createdAt: z.string(),
  updatedAt: z.string(),
  resolvedAt: z.string().nullable(),
  anchorText: z.string().nullish(),
})

export type OutlineComment = z.infer<typeof CommentSchema>

export const AuthInfoSchema = z.object({
  user: z.object({ id: z.string().min(1), name: z.string(), email: z.string().nullish() }),
  team: z.object({ id: z.string().min(1), name: z.string() }),
})

export type OutlineAuthInfo = z.infer<typeof AuthInfoSchema>

export const PaginationSchema = z.object({
  limit: z.number().int(),
  offset: z.number().int(),
  total: z.number().int().optional(),
})

export type OutlinePagination = z.infer<typeof PaginationSchema>

export const SearchHitSchema = z.object({
  context: z.string().nullish(),
  document: DocumentSchema,
})

export type OutlineSearchHit = z.infer<typeof SearchHitSchema>

export const MembershipsSchema = z.object({
  memberships: z.array(z.object({ id: z.string(), userId: z.string() })),
})

export const GroupMembershipsSchema = z.object({
  groupMemberships: z.array(z.object({ id: z.string(), groupId: z.string() })),
})

export const SharesSchema = z.object({
  shares: z.array(z.object({ id: z.string(), published: z.boolean() })),
})

export const MovedSchema = z.object({ documents: z.array(DocumentSchema) })

const AttachmentSchema = z.object({
  id: z.string(),
  name: z.string(),
  contentType: z.string(),
  url: z.string(),
})

export const AttachmentUploadSchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("post"),
    uploadUrl: z.string(),
    form: z.record(z.string(), z.string()),
    attachment: AttachmentSchema,
  }),
  z.object({
    mode: z.literal("put"),
    url: z.string(),
    headers: z.record(z.string(), z.string()),
    attachment: AttachmentSchema,
  }),
])

export type OutlineAttachmentUpload = z.infer<typeof AttachmentUploadSchema>
