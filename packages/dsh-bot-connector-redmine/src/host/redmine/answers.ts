import { z } from "zod"

const Identifier = z.number().int()
const Name = z.string()

export const IdNameSchema = z.object({ id: Identifier, name: Name }).strip()

export const ProjectRefSchema = z.object({ id: Identifier, name: Name }).strip()

export const StatusRefSchema = z
  .object({ id: Identifier, name: Name, is_closed: z.boolean().optional() })
  .strip()

export const EnumerationSchema = z
  .object({
    id: Identifier,
    name: Name,
    is_default: z.boolean().optional(),
    active: z.boolean().optional(),
  })
  .strip()

export const RedmineUserSchema = z
  .object({
    id: Identifier,
    login: Name,
    firstname: Name,
    lastname: Name,
    mail: z.string().optional(),
  })
  .strip()

export const CurrentUserSchema = z.object({ user: RedmineUserSchema }).strip()

export const AttachmentSchema = z
  .object({
    id: Identifier,
    filename: Name,
    filesize: z.number().int(),
    content_type: z.string().nullish(),
    description: z.string().nullish(),
    author: IdNameSchema.optional(),
    created_on: z.string(),
  })
  .strip()

export const JournalSchema = z
  .object({
    id: Identifier,
    user: IdNameSchema.optional(),
    notes: z.string().nullish(),
    created_on: z.string(),
    updated_on: z.string().nullish(),
    private_notes: z.boolean().optional(),
  })
  .strip()

export const RelationSchema = z
  .object({
    id: Identifier,
    issue_id: Identifier,
    issue_to_id: Identifier,
    relation_type: Name,
    delay: z.number().nullish(),
  })
  .strip()

export interface ChildNode {
  readonly id: number
  readonly tracker?: { readonly id: number; readonly name: string }
  readonly subject: string
  readonly children?: readonly ChildNode[]
}

export const ChildSchema: z.ZodType<ChildNode> = z.lazy(() =>
  z
    .object({
      id: Identifier,
      tracker: IdNameSchema.optional(),
      subject: Name,
      children: z.array(ChildSchema).optional(),
    })
    .strip(),
)

export const IssueSchema = z
  .object({
    id: Identifier,
    project: ProjectRefSchema,
    tracker: IdNameSchema.optional(),
    status: StatusRefSchema.optional(),
    priority: IdNameSchema.optional(),
    author: IdNameSchema.optional(),
    assigned_to: IdNameSchema.optional(),
    category: IdNameSchema.optional(),
    fixed_version: IdNameSchema.optional(),
    parent: z.object({ id: Identifier }).strip().optional(),
    subject: Name,
    description: z.string().nullish(),
    start_date: z.string().nullish(),
    due_date: z.string().nullish(),
    done_ratio: z.number().nullish(),
    is_private: z.boolean().optional(),
    estimated_hours: z.number().nullish(),
    spent_hours: z.number().nullish(),
    total_spent_hours: z.number().nullish(),
    created_on: z.string(),
    updated_on: z.string(),
    closed_on: z.string().nullish(),
    attachments: z.array(AttachmentSchema).optional(),
    journals: z.array(JournalSchema).optional(),
    children: z.array(ChildSchema).optional(),
    relations: z.array(RelationSchema).optional(),
    watchers: z.array(IdNameSchema).optional(),
    allowed_statuses: z.array(StatusRefSchema).optional(),
  })
  .strip()

export const CategorySchema = z
  .object({
    id: Identifier,
    project: ProjectRefSchema.optional(),
    name: Name,
    assigned_to: IdNameSchema.optional(),
  })
  .strip()

export const ProjectSchema = z
  .object({
    id: Identifier,
    name: Name,
    identifier: Name,
    description: z.string().nullish(),
    status: z.number().int(),
    is_public: z.boolean(),
    parent: ProjectRefSchema.optional(),
    created_on: z.string(),
    updated_on: z.string(),
    trackers: z.array(IdNameSchema).optional(),
    issue_categories: z.array(CategorySchema).optional(),
    enabled_modules: z.array(z.object({ name: Name }).strip()).optional(),
    time_entry_activities: z.array(EnumerationSchema).optional(),
    issue_custom_fields: z.array(IdNameSchema).optional(),
  })
  .strip()

export const MembershipSchema = z
  .object({
    id: Identifier,
    project: ProjectRefSchema,
    user: IdNameSchema.optional(),
    group: IdNameSchema.optional(),
    roles: z.array(IdNameSchema),
  })
  .strip()

export const VersionSchema = z
  .object({
    id: Identifier,
    project: ProjectRefSchema.optional(),
    name: Name,
    description: z.string().nullish(),
    status: z.string().nullish(),
    due_date: z.string().nullish(),
    sharing: z.string().nullish(),
    created_on: z.string(),
    updated_on: z.string(),
  })
  .strip()

export const TimeEntrySchema = z
  .object({
    id: Identifier,
    project: ProjectRefSchema,
    issue: z.object({ id: Identifier }).strip().optional(),
    user: IdNameSchema,
    activity: IdNameSchema.optional(),
    hours: z.number(),
    comments: z.string().nullish(),
    spent_on: z.string(),
    created_on: z.string(),
    updated_on: z.string(),
  })
  .strip()

export const WikiPageSummarySchema = z
  .object({
    title: Name,
    parent: z.object({ title: Name }).strip().optional(),
    version: z.number().int(),
    project: ProjectRefSchema.optional(),
    created_on: z.string(),
    updated_on: z.string(),
  })
  .strip()

export const WikiPageSchema = z
  .object({
    title: Name,
    parent: z.object({ title: Name }).strip().optional(),
    text: z.string(),
    version: z.number().int(),
    author: IdNameSchema.optional(),
    comments: z.string().nullish(),
    project: ProjectRefSchema.optional(),
    created_on: z.string(),
    updated_on: z.string(),
    attachments: z.array(AttachmentSchema).optional(),
  })
  .strip()

export const SearchResultSchema = z
  .object({
    id: z.union([Identifier, Name]),
    title: Name,
    type: z.string(),
    url: z.string(),
    description: z.string().nullish(),
    datetime: z.string().nullish(),
  })
  .strip()

const PaginationSchema = z.object({
  total_count: z.number().int(),
  offset: z.number().int(),
  limit: z.number().int(),
})

export const IssuesPageSchema = z
  .object({ issues: z.array(IssueSchema), ...PaginationSchema.shape })
  .strip()

export const ProjectPageSchema = z
  .object({ projects: z.array(ProjectSchema), ...PaginationSchema.shape })
  .strip()

export const MembershipPageSchema = z
  .object({ memberships: z.array(MembershipSchema), ...PaginationSchema.shape })
  .strip()

export const TimeEntryPageSchema = z
  .object({ time_entries: z.array(TimeEntrySchema), ...PaginationSchema.shape })
  .strip()

export const SearchPageSchema = z
  .object({ results: z.array(SearchResultSchema), ...PaginationSchema.shape })
  .strip()

export const IssueAnswerSchema = z.object({ issue: IssueSchema }).strip()
export const ProjectAnswerSchema = z.object({ project: ProjectSchema }).strip()
export const WikiPageAnswerSchema = z.object({ wiki_page: WikiPageSchema }).strip()
export const AttachmentAnswerSchema = z.object({ attachment: AttachmentSchema }).strip()
export const UploadSchema = z
  .object({ upload: z.object({ id: Identifier, token: Name }).strip() })
  .strip()
export const TimeEntryAnswerSchema = z.object({ time_entry: TimeEntrySchema }).strip()
export const WikiIndexSchema = z.object({ wiki_pages: z.array(WikiPageSummarySchema) }).strip()
export const TrackersSchema = z.object({ trackers: z.array(IdNameSchema) }).strip()
export const StatusesSchema = z.object({ issue_statuses: z.array(StatusRefSchema) }).strip()
export const PrioritiesSchema = z.object({ issue_priorities: z.array(EnumerationSchema) }).strip()
export const ActivitiesSchema = z
  .object({ time_entry_activities: z.array(EnumerationSchema) })
  .strip()
export const CategoriesSchema = z.object({ issue_categories: z.array(CategorySchema) }).strip()
export const VersionsSchema = z.object({ versions: z.array(VersionSchema) }).strip()

export type RedmineUser = z.infer<typeof RedmineUserSchema>
export type RedmineAttachment = z.infer<typeof AttachmentSchema>
export type RedmineJournal = z.infer<typeof JournalSchema>
export type RedmineRelation = z.infer<typeof RelationSchema>
export type RedmineIssue = z.infer<typeof IssueSchema>
export type RedmineCategory = z.infer<typeof CategorySchema>
export type RedmineProject = z.infer<typeof ProjectSchema>
export type RedmineMembership = z.infer<typeof MembershipSchema>
export type RedmineVersion = z.infer<typeof VersionSchema>
export type RedmineTimeEntry = z.infer<typeof TimeEntrySchema>
export type RedmineWikiSummary = z.infer<typeof WikiPageSummarySchema>
export type RedmineWikiPage = z.infer<typeof WikiPageSchema>
export type RedmineSearchResult = z.infer<typeof SearchResultSchema>
export type RedmineUpload = z.infer<typeof UploadSchema>["upload"]
