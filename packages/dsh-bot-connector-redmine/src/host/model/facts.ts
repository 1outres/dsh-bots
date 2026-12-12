import type { ConnectorPreviewField } from "@loutres/dsh-bot-core"
import { oneLine } from "@loutres/dsh-bot-mail"
import { z } from "zod"
import type {
  RedmineIssue,
  RedmineProject,
  RedmineTimeEntry,
  RedmineWikiPage,
} from "../redmine/answers"
import { issueUrl, wikiUrl } from "./urls"

export const NamedRefSchema = z.object({ id: z.number().int(), name: z.string() })

export type NamedRef = z.infer<typeof NamedRefSchema>

export const StatusRefSchema = NamedRefSchema.extend({ isClosed: z.boolean().nullable() })

export const IssueFactsSchema = z.object({
  id: z.number().int(),
  subject: z.string(),
  url: z.string(),
  projectId: z.number().int(),
  projectName: z.string(),
  tracker: NamedRefSchema.nullable(),
  status: StatusRefSchema.nullable(),
  priority: NamedRefSchema.nullable(),
  assignee: NamedRefSchema.nullable(),
  category: z.string().nullable(),
  version: z.string().nullable(),
  parentId: z.number().int().nullable(),
  startDate: z.string().nullable(),
  dueDate: z.string().nullable(),
  estimatedHours: z.number().nullable(),
  doneRatio: z.number().nullable(),
  isPrivate: z.boolean(),
  watchers: z.array(NamedRefSchema).nullable(),
  updatedOn: z.string(),
  totalSpentHours: z.number().nullable(),
})

export type IssueFacts = z.infer<typeof IssueFactsSchema>

const named = (ref: { readonly id: number; readonly name: string } | undefined): NamedRef | null =>
  ref === undefined ? null : { id: ref.id, name: ref.name }

export function issueFactsOf(server: string, issue: RedmineIssue): IssueFacts {
  return {
    id: issue.id,
    subject: issue.subject,
    url: issueUrl(server, issue.id),
    projectId: issue.project.id,
    projectName: issue.project.name,
    tracker: named(issue.tracker),
    status:
      issue.status === undefined
        ? null
        : {
            id: issue.status.id,
            name: issue.status.name,
            isClosed: issue.status.is_closed ?? null,
          },
    priority: named(issue.priority),
    assignee: named(issue.assigned_to),
    category: issue.category?.name ?? null,
    version: issue.fixed_version?.name ?? null,
    parentId: issue.parent?.id ?? null,
    startDate: issue.start_date ?? null,
    dueDate: issue.due_date ?? null,
    estimatedHours: issue.estimated_hours ?? null,
    doneRatio: issue.done_ratio ?? null,
    isPrivate: issue.is_private === true,
    watchers:
      issue.watchers === undefined
        ? null
        : issue.watchers.map((watcher) => ({ id: watcher.id, name: watcher.name })),
    updatedOn: issue.updated_on,
    totalSpentHours: issue.total_spent_hours ?? null,
  }
}

export function issueFactFields(facts: IssueFacts): ConnectorPreviewField[] {
  return [
    { label: "Issue", value: `#${facts.id} ${oneLine(facts.subject)}` },
    { label: "Project", value: oneLine(facts.projectName) },
    { label: "Status", value: facts.status === null ? "unknown" : oneLine(facts.status.name) },
    {
      label: "Assigned to",
      value: facts.assignee === null ? "nobody" : oneLine(facts.assignee.name),
    },
    { label: "Private", value: facts.isPrivate ? "yes" : "no" },
    { label: "Updated", value: facts.updatedOn },
  ]
}

export const WikiFactsSchema = z.object({
  projectId: z.number().int(),
  projectName: z.string(),
  projectIdentifier: z.string(),
  title: z.string(),
  version: z.number().int().nullable(),
  updatedOn: z.string().nullable(),
  parentTitle: z.string().nullable(),
  url: z.string(),
})

export type WikiFacts = z.infer<typeof WikiFactsSchema>

export function wikiFactsOf(
  server: string,
  project: RedmineProject,
  page: RedmineWikiPage,
): WikiFacts {
  return {
    projectId: project.id,
    projectName: project.name,
    projectIdentifier: project.identifier,
    title: page.title,
    version: page.version,
    updatedOn: page.updated_on,
    parentTitle: page.parent?.title ?? null,
    url: wikiUrl(server, project.identifier, page.title),
  }
}

export function newWikiFacts(server: string, project: RedmineProject, title: string): WikiFacts {
  return {
    projectId: project.id,
    projectName: project.name,
    projectIdentifier: project.identifier,
    title,
    version: null,
    updatedOn: null,
    parentTitle: null,
    url: wikiUrl(server, project.identifier, title),
  }
}

export function wikiFactFields(facts: WikiFacts): ConnectorPreviewField[] {
  return [
    { label: "Project", value: oneLine(facts.projectName) },
    { label: "Page", value: oneLine(facts.title) },
    {
      label: "Current version",
      value: facts.version === null ? "a new page" : String(facts.version),
    },
    ...(facts.parentTitle === null ? [] : [{ label: "Parent", value: oneLine(facts.parentTitle) }]),
  ]
}

export const TimeEntryFactsSchema = z.object({
  id: z.number().int(),
  projectId: z.number().int(),
  projectName: z.string(),
  issueId: z.number().int().nullable(),
  issueSubject: z.string().nullable(),
  hours: z.number(),
  spentOn: z.string(),
  activity: z.string().nullable(),
  comments: z.string(),
  updatedOn: z.string(),
})

export type TimeEntryFacts = z.infer<typeof TimeEntryFactsSchema>

export function timeEntryFactsOf(entry: RedmineTimeEntry): TimeEntryFacts {
  return {
    id: entry.id,
    projectId: entry.project.id,
    projectName: entry.project.name,
    issueId: entry.issue?.id ?? null,
    issueSubject: null,
    hours: entry.hours,
    spentOn: entry.spent_on,
    activity: entry.activity?.name ?? null,
    comments: entry.comments ?? "",
    updatedOn: entry.updated_on,
  }
}

export function timeEntryFactFields(facts: TimeEntryFacts): ConnectorPreviewField[] {
  return [
    { label: "Entry", value: `#${facts.id}` },
    { label: "Project", value: oneLine(facts.projectName) },
    ...(facts.issueId === null
      ? []
      : [
          {
            label: "Issue",
            value: `#${facts.issueId}${facts.issueSubject === null ? "" : ` ${oneLine(facts.issueSubject)}`}`,
          },
        ]),
    { label: "Hours", value: String(facts.hours) },
    { label: "Date", value: facts.spentOn },
    ...(facts.activity === null ? [] : [{ label: "Activity", value: oneLine(facts.activity) }]),
    ...(facts.comments === "" ? [] : [{ label: "Comments", value: oneLine(facts.comments) }]),
  ]
}

export type FieldChange = {
  readonly label: string
  readonly now: string
  readonly next: string
}

export function changeFields(changes: readonly FieldChange[]): ConnectorPreviewField[] {
  return changes.map((change) => ({
    label: change.label,
    value:
      change.now === "" ? oneLine(change.next) : `${oneLine(change.now)} → ${oneLine(change.next)}`,
  }))
}
