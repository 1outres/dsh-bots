import type { ConnectorJson } from "@1outres/dsh-bot-core"
import type { z } from "zod"
import {
  ActivitiesSchema,
  AttachmentAnswerSchema,
  CategoriesSchema,
  CurrentUserSchema,
  IssueAnswerSchema,
  IssuesPageSchema,
  MembershipPageSchema,
  PrioritiesSchema,
  ProjectAnswerSchema,
  ProjectPageSchema,
  type RedmineAttachment,
  type RedmineCategory,
  type RedmineIssue,
  type RedmineMembership,
  type RedmineProject,
  type RedmineSearchResult,
  type RedmineTimeEntry,
  type RedmineUpload,
  type RedmineUser,
  type RedmineVersion,
  type RedmineWikiPage,
  type RedmineWikiSummary,
  SearchPageSchema,
  StatusesSchema,
  TimeEntryAnswerSchema,
  TimeEntryPageSchema,
  TrackersSchema,
  UploadSchema,
  VersionsSchema,
  WikiIndexSchema,
  WikiPageAnswerSchema,
} from "./answers"
import type {
  RedmineAnswer,
  RedmineApi,
  RedmineDownload,
  RedmineQuery,
  RedmineRequest,
} from "./api"
import { RedmineError } from "./failure"

export interface PageRequest {
  readonly limit: number
  readonly offset: number
}

export interface RedminePage<T> {
  readonly items: readonly T[]
  readonly total: number
  readonly offset: number
  readonly limit: number
}

export interface IssueListRequest extends PageRequest {
  readonly project?: string
  readonly status?: string
  readonly assignee?: string
  readonly author?: string
  readonly tracker?: number
  readonly version?: number
  readonly parent?: string
  readonly updatedFrom?: string
  readonly sort?: string
}

export interface SearchRequest extends PageRequest {
  readonly query: string
  readonly project?: string
  readonly type?: string
  readonly openIssues?: boolean
  readonly titlesOnly?: boolean
}

export interface TimeEntryListRequest extends PageRequest {
  readonly user?: string
  readonly project?: string
  readonly issue?: number
  readonly from?: string
  readonly to?: string
}

export interface UploadRef {
  readonly token: string
  readonly filename: string
  readonly contentType?: string
  readonly description?: string
}

export interface IssueWrite {
  readonly project?: string
  readonly tracker?: number
  readonly status?: number
  readonly priority?: number
  readonly subject?: string
  readonly description?: string
  readonly assignee?: number
  readonly category?: number
  readonly version?: number
  readonly parent?: number
  readonly startDate?: string
  readonly dueDate?: string
  readonly estimatedHours?: number
  readonly doneRatio?: number
  readonly isPrivate?: boolean
  readonly customFields?: readonly { readonly id: number; readonly value: string }[]
  readonly uploads?: readonly UploadRef[]
  readonly notes?: string
  readonly privateNotes?: boolean
}

export type NewIssue = IssueWrite & {
  readonly project: string
  readonly subject: string
  readonly watchers?: readonly number[]
}

export interface TimeEntryWrite {
  readonly project?: string
  readonly issue?: number
  readonly spentOn?: string
  readonly hours?: number
  readonly activity?: number
  readonly comments?: string
}

export type NewTimeEntry = TimeEntryWrite & { readonly hours: number }

export interface WikiWrite {
  readonly text?: string
  readonly comments?: string
  readonly version?: number
  readonly parentTitle?: string
  readonly uploads?: readonly UploadRef[]
}

export type ChoiceGroup = "trackers" | "statuses" | "priorities" | "activities" | "categories"

export type Choice =
  | { readonly kind: "tracker"; readonly id: number; readonly name: string }
  | {
      readonly kind: "status"
      readonly id: number
      readonly name: string
      readonly isClosed?: boolean
    }
  | {
      readonly kind: "priority" | "activity"
      readonly id: number
      readonly name: string
      readonly isDefault?: boolean
      readonly active?: boolean
    }
  | {
      readonly kind: "category"
      readonly id: number
      readonly name: string
      readonly project?: string
      readonly assignedTo?: string
    }

export interface RedmineClient {
  currentUser(signal: AbortSignal): Promise<RedmineUser>
  search(request: SearchRequest, signal: AbortSignal): Promise<RedminePage<RedmineSearchResult>>
  issues(request: IssueListRequest, signal: AbortSignal): Promise<RedminePage<RedmineIssue>>
  issue(id: number, signal: AbortSignal): Promise<RedmineIssue>
  projects(page: PageRequest, signal: AbortSignal): Promise<RedminePage<RedmineProject>>
  project(id: string, signal: AbortSignal): Promise<RedmineProject>
  memberships(
    project: string,
    page: PageRequest,
    signal: AbortSignal,
  ): Promise<RedminePage<RedmineMembership>>
  versions(project: string, signal: AbortSignal): Promise<readonly RedmineVersion[]>
  choices(
    kind: ChoiceGroup,
    project: string | undefined,
    signal: AbortSignal,
  ): Promise<readonly Choice[]>
  timeEntries(
    request: TimeEntryListRequest,
    signal: AbortSignal,
  ): Promise<RedminePage<RedmineTimeEntry>>
  wikiPages(project: string, signal: AbortSignal): Promise<readonly RedmineWikiSummary[]>
  wikiPage(project: string, title: string, signal: AbortSignal): Promise<RedmineWikiPage>
  createIssue(issue: NewIssue, signal: AbortSignal): Promise<RedmineIssue>
  updateIssue(id: number, issue: IssueWrite, signal: AbortSignal): Promise<void>
  addWatcher(id: number, user: number, signal: AbortSignal): Promise<void>
  removeWatcher(id: number, user: number, signal: AbortSignal): Promise<void>
  deleteIssue(id: number, signal: AbortSignal): Promise<void>
  timeEntry(id: number, signal: AbortSignal): Promise<RedmineTimeEntry>
  createTimeEntry(entry: NewTimeEntry, signal: AbortSignal): Promise<RedmineTimeEntry>
  updateTimeEntry(id: number, entry: TimeEntryWrite, signal: AbortSignal): Promise<void>
  deleteTimeEntry(id: number, signal: AbortSignal): Promise<void>
  writeWikiPage(
    project: string,
    title: string,
    page: WikiWrite,
    signal: AbortSignal,
  ): Promise<RedmineWikiPage | undefined>
  deleteWikiPage(project: string, title: string, signal: AbortSignal): Promise<void>
  upload(
    filename: string,
    contentType: string,
    data: Uint8Array,
    signal: AbortSignal,
  ): Promise<RedmineUpload>
  attachment(id: number, signal: AbortSignal): Promise<RedmineAttachment>
  attachmentFile(id: number, maxBytes: number, signal: AbortSignal): Promise<RedmineDownload>
}

const ISSUE_INCLUDES = [
  "journals",
  "attachments",
  "children",
  "relations",
  "watchers",
  "allowed_statuses",
].join(",")

const PROJECT_INCLUDES = [
  "trackers",
  "issue_categories",
  "enabled_modules",
  "time_entry_activities",
  "issue_custom_fields",
].join(",")

const paginationQuery = (page: PageRequest): RedmineQuery => ({
  limit: String(page.limit),
  offset: String(page.offset),
})

const queryOf = (fields: Readonly<Record<string, string | number | undefined>>): RedmineQuery => {
  const query: Record<string, string> = {}
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) query[key] = String(value)
  }
  return query
}

const segment = (value: string | number) => encodeURIComponent(String(value))

function parsed<S extends z.ZodType>(path: string, schema: S, value: unknown): z.infer<S> {
  const result = schema.safeParse(value)
  if (result.success) return result.data
  const [issue] = result.error.issues
  const where = issue === undefined || issue.path.length === 0 ? "" : `${issue.path.join(".")}: `
  throw new RedmineError({
    kind: "unexpected",
    path,
    problem: `${where}${issue?.code ?? "invalid"}`,
  })
}

function answerOf(path: string, reply: RedmineAnswer): unknown {
  switch (reply.kind) {
    case "answer":
      return reply.value
    case "empty":
      throw new RedmineError({ kind: "unexpected", path, problem: "it has no content" })
  }
}

function pageOf<T>(
  items: readonly T[],
  meta: {
    readonly total_count: number
    readonly offset: number
    readonly limit: number
  },
): RedminePage<T> {
  return {
    items,
    total: meta.total_count,
    offset: meta.offset,
    limit: meta.limit,
  }
}

const uploadsJsonOf = (uploads: readonly UploadRef[]) =>
  uploads.map((upload) => ({
    token: upload.token,
    filename: upload.filename,
    ...(upload.contentType === undefined ? {} : { content_type: upload.contentType }),
    ...(upload.description === undefined ? {} : { description: upload.description }),
  }))

function issueJsonOf(issue: IssueWrite): Record<string, ConnectorJson> {
  const json: Record<string, ConnectorJson> = {}
  const put = (key: string, value: ConnectorJson | undefined) => {
    if (value !== undefined) json[key] = value
  }
  put("project_id", issue.project)
  put("tracker_id", issue.tracker)
  put("status_id", issue.status)
  put("priority_id", issue.priority)
  put("subject", issue.subject)
  put("description", issue.description)
  put("assigned_to_id", issue.assignee)
  put("category_id", issue.category)
  put("fixed_version_id", issue.version)
  put("parent_issue_id", issue.parent)
  put("start_date", issue.startDate)
  put("due_date", issue.dueDate)
  put("estimated_hours", issue.estimatedHours)
  put("done_ratio", issue.doneRatio)
  put("is_private", issue.isPrivate)
  put(
    "custom_fields",
    issue.customFields === undefined
      ? undefined
      : issue.customFields.map((field) => ({ id: field.id, value: field.value })),
  )
  put("uploads", issue.uploads === undefined ? undefined : uploadsJsonOf(issue.uploads))
  put("notes", issue.notes)
  put("private_notes", issue.privateNotes)
  return json
}

function timeEntryJsonOf(entry: TimeEntryWrite): ConnectorJson {
  const json: Record<string, ConnectorJson> = {}
  const put = (key: string, value: ConnectorJson | undefined) => {
    if (value !== undefined) json[key] = value
  }
  put("project_id", entry.project)
  put("issue_id", entry.issue)
  put("spent_on", entry.spentOn)
  put("hours", entry.hours)
  put("activity_id", entry.activity)
  put("comments", entry.comments)
  return json
}

function wikiJsonOf(page: WikiWrite): ConnectorJson {
  const json: Record<string, ConnectorJson> = {}
  const put = (key: string, value: ConnectorJson | undefined) => {
    if (value !== undefined) json[key] = value
  }
  put("text", page.text)
  put("comments", page.comments)
  put("version", page.version)
  put("parent_title", page.parentTitle)
  put("uploads", page.uploads === undefined ? undefined : uploadsJsonOf(page.uploads))
  return json
}

export function createRedmineClient(api: RedmineApi): RedmineClient {
  const data = async <S extends z.ZodType>(
    request: RedmineRequest,
    schema: S,
    signal: AbortSignal,
  ): Promise<z.infer<S>> => {
    const value = answerOf(request.path, await api.call(request, signal))
    return parsed(request.path, schema, value)
  }

  const optionalData = async <S extends z.ZodType>(
    request: RedmineRequest,
    schema: S,
    signal: AbortSignal,
  ): Promise<z.infer<S> | undefined> => {
    const reply = await api.call(request, signal)
    if (reply.kind === "empty") return undefined
    return parsed(request.path, schema, reply.value)
  }

  const write = async (request: RedmineRequest, signal: AbortSignal): Promise<void> => {
    await api.call(request, signal)
  }

  const wikiPath = (project: string, title: string) =>
    `/projects/${segment(project)}/wiki/${segment(title)}.json`

  return {
    async currentUser(signal) {
      const answer = await data(
        { method: "GET", path: "/users/current.json" },
        CurrentUserSchema,
        signal,
      )
      return answer.user
    },
    async search(request, signal) {
      const path =
        request.project === undefined
          ? "/search.json"
          : `/projects/${segment(request.project)}/search.json`
      const answer = await data(
        {
          method: "GET",
          path,
          query: queryOf({
            q: request.query,
            ...(request.type === undefined ? {} : { [request.type]: "1" }),
            ...(request.openIssues === true ? { open_issues: "1" } : {}),
            ...(request.titlesOnly === true ? { titles_only: "1" } : {}),
            ...paginationQuery(request),
          }),
        },
        SearchPageSchema,
        signal,
      )
      return pageOf(answer.results, answer)
    },
    async issues(request, signal) {
      const answer = await data(
        {
          method: "GET",
          path: "/issues.json",
          query: queryOf({
            ...(request.project === undefined ? {} : { project_id: request.project }),
            ...(request.status === undefined ? {} : { status_id: request.status }),
            ...(request.assignee === undefined ? {} : { assigned_to_id: request.assignee }),
            ...(request.author === undefined ? {} : { author_id: request.author }),
            ...(request.tracker === undefined ? {} : { tracker_id: request.tracker }),
            ...(request.version === undefined ? {} : { fixed_version_id: request.version }),
            ...(request.parent === undefined ? {} : { parent_id: request.parent }),
            ...(request.updatedFrom === undefined
              ? {}
              : { updated_on: `>=${request.updatedFrom}` }),
            ...(request.sort === undefined ? {} : { sort: request.sort }),
            ...paginationQuery(request),
          }),
        },
        IssuesPageSchema,
        signal,
      )
      return pageOf(answer.issues, answer)
    },
    async issue(id, signal) {
      const answer = await data(
        {
          method: "GET",
          path: `/issues/${segment(id)}.json`,
          query: { include: ISSUE_INCLUDES },
        },
        IssueAnswerSchema,
        signal,
      )
      return answer.issue
    },
    async projects(page, signal) {
      const answer = await data(
        { method: "GET", path: "/projects.json", query: paginationQuery(page) },
        ProjectPageSchema,
        signal,
      )
      return pageOf(answer.projects, answer)
    },
    async project(id, signal) {
      const answer = await data(
        {
          method: "GET",
          path: `/projects/${segment(id)}.json`,
          query: { include: PROJECT_INCLUDES },
        },
        ProjectAnswerSchema,
        signal,
      )
      return answer.project
    },
    async memberships(project, page, signal) {
      const answer = await data(
        {
          method: "GET",
          path: `/projects/${segment(project)}/memberships.json`,
          query: paginationQuery(page),
        },
        MembershipPageSchema,
        signal,
      )
      return pageOf(answer.memberships, answer)
    },
    async versions(project, signal) {
      const answer = await data(
        { method: "GET", path: `/projects/${segment(project)}/versions.json` },
        VersionsSchema,
        signal,
      )
      return answer.versions
    },
    async choices(kind, project, signal) {
      switch (kind) {
        case "trackers": {
          const answer = await data(
            { method: "GET", path: "/trackers.json" },
            TrackersSchema,
            signal,
          )
          return answer.trackers.map((entry) => ({
            kind: "tracker",
            id: entry.id,
            name: entry.name,
          }))
        }
        case "statuses": {
          const answer = await data(
            { method: "GET", path: "/issue_statuses.json" },
            StatusesSchema,
            signal,
          )
          return answer.issue_statuses.map((entry) => ({
            kind: "status",
            id: entry.id,
            name: entry.name,
            ...(entry.is_closed === undefined ? {} : { isClosed: entry.is_closed }),
          }))
        }
        case "priorities": {
          const answer = await data(
            { method: "GET", path: "/enumerations/issue_priorities.json" },
            PrioritiesSchema,
            signal,
          )
          return answer.issue_priorities.map((entry) => ({
            kind: "priority",
            id: entry.id,
            name: entry.name,
            ...(entry.is_default === undefined ? {} : { isDefault: entry.is_default }),
            ...(entry.active === undefined ? {} : { active: entry.active }),
          }))
        }
        case "activities": {
          const answer = await data(
            { method: "GET", path: "/enumerations/time_entry_activities.json" },
            ActivitiesSchema,
            signal,
          )
          return answer.time_entry_activities.map((entry) => ({
            kind: "activity",
            id: entry.id,
            name: entry.name,
            ...(entry.is_default === undefined ? {} : { isDefault: entry.is_default }),
            ...(entry.active === undefined ? {} : { active: entry.active }),
          }))
        }
        case "categories": {
          if (project === undefined) {
            throw new Error("a project is needed for the issue categories")
          }
          const answer = await data(
            { method: "GET", path: `/projects/${segment(project)}/issue_categories.json` },
            CategoriesSchema,
            signal,
          )
          return answer.issue_categories.map((entry: RedmineCategory) => ({
            kind: "category",
            id: entry.id,
            name: entry.name,
            ...(entry.project === undefined ? {} : { project: entry.project.name }),
            ...(entry.assigned_to === undefined ? {} : { assignedTo: entry.assigned_to.name }),
          }))
        }
      }
    },
    async timeEntries(request, signal) {
      const answer = await data(
        {
          method: "GET",
          path: "/time_entries.json",
          query: queryOf({
            user_id: request.user ?? "me",
            ...(request.project === undefined ? {} : { project_id: request.project }),
            ...(request.issue === undefined ? {} : { issue_id: request.issue }),
            ...(request.from === undefined ? {} : { from: request.from }),
            ...(request.to === undefined ? {} : { to: request.to }),
            ...paginationQuery(request),
          }),
        },
        TimeEntryPageSchema,
        signal,
      )
      return pageOf(answer.time_entries, answer)
    },
    async wikiPages(project, signal) {
      const answer = await data(
        { method: "GET", path: `/projects/${segment(project)}/wiki/index.json` },
        WikiIndexSchema,
        signal,
      )
      return answer.wiki_pages
    },
    async wikiPage(project, title, signal) {
      const answer = await data(
        {
          method: "GET",
          path: wikiPath(project, title),
          query: { include: "attachments" },
        },
        WikiPageAnswerSchema,
        signal,
      )
      return answer.wiki_page
    },
    async createIssue(issue, signal) {
      const answer = await data(
        {
          method: "POST",
          path: "/issues.json",
          body: {
            kind: "json",
            value: {
              issue: {
                ...issueJsonOf(issue),
                ...(issue.watchers === undefined ? {} : { watcher_user_ids: [...issue.watchers] }),
              },
            },
          },
        },
        IssueAnswerSchema,
        signal,
      )
      return answer.issue
    },
    async updateIssue(id, issue, signal) {
      await write(
        {
          method: "PUT",
          path: `/issues/${segment(id)}.json`,
          body: { kind: "json", value: { issue: issueJsonOf(issue) } },
        },
        signal,
      )
    },
    async addWatcher(id, user, signal) {
      await write(
        {
          method: "POST",
          path: `/issues/${segment(id)}/watchers.json`,
          body: { kind: "json", value: { user_id: user } },
        },
        signal,
      )
    },
    async removeWatcher(id, user, signal) {
      await write(
        { method: "DELETE", path: `/issues/${segment(id)}/watchers/${segment(user)}.json` },
        signal,
      )
    },
    async deleteIssue(id, signal) {
      await write({ method: "DELETE", path: `/issues/${segment(id)}.json` }, signal)
    },
    async timeEntry(id, signal) {
      const answer = await data(
        { method: "GET", path: `/time_entries/${segment(id)}.json` },
        TimeEntryAnswerSchema,
        signal,
      )
      return answer.time_entry
    },
    async createTimeEntry(entry, signal) {
      const answer = await data(
        {
          method: "POST",
          path: "/time_entries.json",
          body: { kind: "json", value: { time_entry: timeEntryJsonOf(entry) } },
        },
        TimeEntryAnswerSchema,
        signal,
      )
      return answer.time_entry
    },
    async updateTimeEntry(id, entry, signal) {
      await write(
        {
          method: "PUT",
          path: `/time_entries/${segment(id)}.json`,
          body: { kind: "json", value: { time_entry: timeEntryJsonOf(entry) } },
        },
        signal,
      )
    },
    async deleteTimeEntry(id, signal) {
      await write({ method: "DELETE", path: `/time_entries/${segment(id)}.json` }, signal)
    },
    async writeWikiPage(project, title, page, signal) {
      const answer = await optionalData(
        {
          method: "PUT",
          path: wikiPath(project, title),
          body: { kind: "json", value: { wiki_page: wikiJsonOf(page) } },
        },
        WikiPageAnswerSchema,
        signal,
      )
      return answer?.wiki_page
    },
    async deleteWikiPage(project, title, signal) {
      await write({ method: "DELETE", path: wikiPath(project, title) }, signal)
    },
    async upload(filename, contentType, bytes, signal) {
      const answer = await data(
        {
          method: "POST",
          path: "/uploads.json",
          query: { filename, content_type: contentType },
          body: { kind: "bytes", type: "application/octet-stream", data: bytes },
        },
        UploadSchema,
        signal,
      )
      return answer.upload
    },
    async attachment(id, signal) {
      const answer = await data(
        { method: "GET", path: `/attachments/${segment(id)}.json` },
        AttachmentAnswerSchema,
        signal,
      )
      return answer.attachment
    },
    async attachmentFile(id, maxBytes, signal) {
      return api.download(`/attachments/download/${segment(id)}`, maxBytes, signal)
    },
  }
}
