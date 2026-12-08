import type { BotConnectorToolDefinition, ConnectorPreviewField } from "@1outres/dsh-bot-core"
import { oneLine } from "@1outres/dsh-bot-mail"
import { z } from "zod"
import { accessOf, type RedmineRun } from "../access"
import { choiceName, memberName, versionName } from "../model/choices"
import {
  changeFields,
  type FieldChange,
  type IssueFacts,
  IssueFactsSchema,
  issueFactFields,
  issueFactsOf,
  type NamedRef,
} from "../model/facts"
import { mentionFields } from "../model/mentions"
import { approvedSnapshot, shownSnapshot, snapshotOf } from "../model/snapshot"
import { issueData, issueSummary } from "../model/text"
import type { RedmineIssue } from "../redmine/answers"
import type { IssueWrite, NewIssue, UploadRef } from "../redmine/client"
import { date, estimatedHours, percent, positive, text, tool } from "./kit"

interface AttachmentArgument {
  readonly token: string
  readonly filename: string
  readonly content_type?: string
  readonly description?: string
}

interface CustomFieldArgument {
  readonly id: number
  readonly value: string
}

interface IssueFieldArguments {
  readonly tracker_id?: number
  readonly status_id?: number
  readonly priority_id?: number
  readonly assigned_to_id?: number
  readonly category_id?: number
  readonly fixed_version_id?: number
  readonly parent_issue_id?: number
  readonly start_date?: string
  readonly due_date?: string
  readonly estimated_hours?: number
  readonly done_ratio?: number
  readonly is_private?: boolean
  readonly custom_fields?: readonly CustomFieldArgument[]
  readonly attachments?: readonly AttachmentArgument[]
}

interface IssueWriteArguments extends IssueFieldArguments {
  readonly subject?: string
  readonly description?: string
  readonly notes?: string
  readonly private_notes?: boolean
}

interface CreateArguments extends IssueWriteArguments {
  readonly project: string
  readonly subject: string
  readonly watcher_ids?: readonly number[]
}

interface UpdateArguments extends IssueWriteArguments {
  readonly issue_id: number
  readonly add_watchers?: readonly number[]
  readonly remove_watchers?: readonly number[]
}

const EMAIL_NOTE = "Redmine may email the project members and watchers"

const attachmentParameter = {
  type: "array",
  items: {
    type: "object",
    properties: {
      token: { type: "string", required: true, description: "The token of redmine_upload_file." },
      filename: { type: "string", required: true, description: "The file name Redmine shows." },
      content_type: { type: "string", description: "The media type." },
      description: { type: "string", description: "A short text about the file." },
    },
    additionalProperties: false,
  },
} as const

const customFieldParameter = {
  type: "array",
  items: {
    type: "object",
    properties: {
      id: { type: "integer", required: true, description: "The custom field id." },
      value: { type: "string", required: true, description: "Its value." },
    },
    additionalProperties: false,
  },
} as const

const watcherIdsParameter = {
  type: "array",
  items: { type: "integer" },
  description: "User ids, from redmine_list_members.",
} as const

const issueFieldParameters = {
  tracker_id: { type: "integer", description: "A tracker id." },
  status_id: { type: "integer", description: "A status id." },
  priority_id: { type: "integer", description: "A priority id." },
  assigned_to_id: { type: "integer", description: "A user id, from redmine_list_members." },
  category_id: { type: "integer", description: "An issue category id of the project." },
  fixed_version_id: { type: "integer", description: "A version id of the project." },
  parent_issue_id: { type: "integer", description: "The id of the parent issue." },
  start_date: { type: "string", description: "The start date (YYYY-MM-DD)." },
  due_date: { type: "string", description: "The due date (YYYY-MM-DD)." },
  estimated_hours: { type: "number", description: "The estimated hours, 0 or more." },
  done_ratio: { type: "integer", description: "The progress, from 0 to 100." },
  is_private: { type: "boolean", description: "true makes the issue private." },
  custom_fields: customFieldParameter,
  attachments: attachmentParameter,
} as const

function uploadsOf(
  attachments: readonly AttachmentArgument[] | undefined,
): readonly UploadRef[] | undefined {
  if (attachments === undefined) return undefined
  return attachments.map((attachment) => ({
    token: attachment.token,
    filename: attachment.filename,
    ...(attachment.content_type === undefined ? {} : { contentType: attachment.content_type }),
    ...(attachment.description === undefined ? {} : { description: attachment.description }),
  }))
}

function checkedSubject(args: { readonly subject?: string }): string | undefined {
  return args.subject === undefined ? undefined : text(args.subject, "subject")
}

function watcherIds(ids: readonly number[], name: string): readonly number[] {
  return [...new Set(ids.map((id) => positive(id, name)))]
}

function watcherChanges(args: UpdateArguments): {
  readonly add: readonly number[]
  readonly remove: readonly number[]
} {
  return {
    add: watcherIds(args.add_watchers ?? [], "add_watchers"),
    remove: watcherIds(args.remove_watchers ?? [], "remove_watchers"),
  }
}

function issueWriteOf(args: IssueWriteArguments): IssueWrite {
  const subject = checkedSubject(args)
  return {
    ...(subject === undefined ? {} : { subject }),
    ...(args.description === undefined ? {} : { description: args.description }),
    ...(args.tracker_id === undefined ? {} : { tracker: positive(args.tracker_id, "tracker_id") }),
    ...(args.status_id === undefined ? {} : { status: positive(args.status_id, "status_id") }),
    ...(args.priority_id === undefined
      ? {}
      : { priority: positive(args.priority_id, "priority_id") }),
    ...(args.assigned_to_id === undefined
      ? {}
      : { assignee: positive(args.assigned_to_id, "assigned_to_id") }),
    ...(args.category_id === undefined
      ? {}
      : { category: positive(args.category_id, "category_id") }),
    ...(args.fixed_version_id === undefined
      ? {}
      : { version: positive(args.fixed_version_id, "fixed_version_id") }),
    ...(args.parent_issue_id === undefined
      ? {}
      : { parent: positive(args.parent_issue_id, "parent_issue_id") }),
    ...(args.start_date === undefined ? {} : { startDate: date(args.start_date, "start_date") }),
    ...(args.due_date === undefined ? {} : { dueDate: date(args.due_date, "due_date") }),
    ...(args.estimated_hours === undefined
      ? {}
      : { estimatedHours: estimatedHours(args.estimated_hours, "estimated_hours") }),
    ...(args.done_ratio === undefined ? {} : { doneRatio: percent(args.done_ratio, "done_ratio") }),
    ...(args.is_private === undefined ? {} : { isPrivate: args.is_private }),
    ...(args.custom_fields === undefined
      ? {}
      : {
          customFields: args.custom_fields.map((field) => ({
            id: positive(field.id, "custom_fields"),
            value: field.value,
          })),
        }),
    ...(args.attachments === undefined ? {} : { uploads: uploadsOf(args.attachments) }),
    ...(args.notes === undefined ? {} : { notes: args.notes }),
    ...(args.private_notes === undefined ? {} : { privateNotes: args.private_notes }),
  }
}

function newIssueOf(args: CreateArguments): NewIssue {
  return {
    ...issueWriteOf(args),
    project: args.project,
    subject: text(args.subject, "subject"),
    ...(args.watcher_ids === undefined
      ? {}
      : { watchers: watcherIds(args.watcher_ids, "watcher_ids") }),
  }
}

const yesNo = (value: boolean) => (value ? "yes" : "no")

function watcherNames(watchers: readonly NamedRef[]): string {
  return watchers.map((watcher) => oneLine(watcher.name)).join(", ")
}

async function createDetails(
  run: RedmineRun,
  args: CreateArguments,
  projectId: number,
): Promise<FieldChange[]> {
  const details: FieldChange[] = []
  const add = (label: string, next: string | null) => {
    if (next !== null) details.push({ label, now: "", next })
  }
  add(
    "Status",
    args.status_id === undefined
      ? null
      : await choiceName(run, "statuses", positive(args.status_id, "status_id")),
  )
  add(
    "Priority",
    args.priority_id === undefined
      ? null
      : await choiceName(run, "priorities", positive(args.priority_id, "priority_id")),
  )
  add(
    "Category",
    args.category_id === undefined
      ? null
      : await choiceName(
          run,
          "categories",
          positive(args.category_id, "category_id"),
          String(projectId),
        ),
  )
  add(
    "Version",
    args.fixed_version_id === undefined
      ? null
      : await versionName(run, projectId, positive(args.fixed_version_id, "fixed_version_id")),
  )
  add(
    "Parent",
    args.parent_issue_id === undefined
      ? null
      : `#${positive(args.parent_issue_id, "parent_issue_id")}`,
  )
  add(
    "Start date",
    args.start_date === undefined ? null : (date(args.start_date, "start_date") ?? null),
  )
  add("Due date", args.due_date === undefined ? null : (date(args.due_date, "due_date") ?? null))
  add(
    "Estimated hours",
    args.estimated_hours === undefined
      ? null
      : String(estimatedHours(args.estimated_hours, "estimated_hours")),
  )
  add(
    "Progress",
    args.done_ratio === undefined ? null : `${percent(args.done_ratio, "done_ratio")}%`,
  )
  add("Watchers", await createdWatchers(run, args, projectId))
  add(
    "Custom fields",
    args.custom_fields === undefined
      ? null
      : args.custom_fields
          .map((field) => `${positive(field.id, "custom_fields")}: ${oneLine(field.value)}`)
          .join(", "),
  )
  return details
}

async function createdWatchers(
  run: RedmineRun,
  args: CreateArguments,
  projectId: number,
): Promise<string | null> {
  if (args.watcher_ids === undefined) return null
  const ids = watcherIds(args.watcher_ids, "watcher_ids")
  if (ids.length === 0) return null
  const names: NamedRef[] = []
  for (const id of ids) names.push({ id, name: await memberName(run, projectId, id) })
  return watcherNames(names)
}

async function changedWatchers(
  run: RedmineRun,
  facts: IssueFacts,
  args: UpdateArguments,
): Promise<FieldChange | undefined> {
  const { add, remove } = watcherChanges(args)
  if (add.length === 0 && remove.length === 0) return undefined
  const watching = facts.watchers
  if (watching === null) {
    throw new Error(
      "Redmine did not send the watchers of this issue; the role of this account needs View watchers",
    )
  }
  for (const id of add) {
    const found = watching.find((watcher) => watcher.id === id)
    if (found !== undefined) throw new Error(`${oneLine(found.name)} already watches this issue`)
  }
  for (const id of remove) {
    if (!watching.some((watcher) => watcher.id === id)) {
      throw new Error(`${await memberName(run, facts.projectId, id)} does not watch this issue`)
    }
  }
  const added: NamedRef[] = []
  for (const id of add) added.push({ id, name: await memberName(run, facts.projectId, id) })
  const kept = watching.filter((watcher) => !remove.includes(watcher.id))
  return {
    label: "Watchers",
    now: watching.length === 0 ? "none" : watcherNames(watching),
    next: watcherNames([...kept, ...added]),
  }
}

async function updateChanges(
  run: RedmineRun,
  facts: IssueFacts,
  args: UpdateArguments,
): Promise<FieldChange[]> {
  const changes: FieldChange[] = []
  const add = (label: string, now: string | null, next: string | null) => {
    if (next !== null && next !== now) changes.push({ label, now: now ?? "none", next })
  }
  add("Subject", facts.subject, checkedSubject(args) ?? null)
  add(
    "Status",
    facts.status?.name ?? null,
    args.status_id === undefined
      ? null
      : await choiceName(run, "statuses", positive(args.status_id, "status_id")),
  )
  add(
    "Tracker",
    facts.tracker?.name ?? null,
    args.tracker_id === undefined
      ? null
      : await choiceName(run, "trackers", positive(args.tracker_id, "tracker_id")),
  )
  add(
    "Priority",
    facts.priority?.name ?? null,
    args.priority_id === undefined
      ? null
      : await choiceName(run, "priorities", positive(args.priority_id, "priority_id")),
  )
  add(
    "Assigned to",
    facts.assignee?.name ?? null,
    args.assigned_to_id === undefined
      ? null
      : await memberName(run, facts.projectId, positive(args.assigned_to_id, "assigned_to_id")),
  )
  add(
    "Category",
    facts.category,
    args.category_id === undefined
      ? null
      : await choiceName(
          run,
          "categories",
          positive(args.category_id, "category_id"),
          String(facts.projectId),
        ),
  )
  add(
    "Version",
    facts.version,
    args.fixed_version_id === undefined
      ? null
      : await versionName(
          run,
          facts.projectId,
          positive(args.fixed_version_id, "fixed_version_id"),
        ),
  )
  add(
    "Parent",
    facts.parentId === null ? null : `#${facts.parentId}`,
    args.parent_issue_id === undefined
      ? null
      : `#${positive(args.parent_issue_id, "parent_issue_id")}`,
  )
  add(
    "Start date",
    facts.startDate,
    args.start_date === undefined ? null : (date(args.start_date, "start_date") ?? null),
  )
  add(
    "Due date",
    facts.dueDate,
    args.due_date === undefined ? null : (date(args.due_date, "due_date") ?? null),
  )
  add(
    "Estimated hours",
    facts.estimatedHours === null ? null : String(facts.estimatedHours),
    args.estimated_hours === undefined
      ? null
      : String(estimatedHours(args.estimated_hours, "estimated_hours")),
  )
  add(
    "Progress",
    facts.doneRatio === null ? null : `${facts.doneRatio}%`,
    args.done_ratio === undefined ? null : `${percent(args.done_ratio, "done_ratio")}%`,
  )
  add(
    "Private",
    yesNo(facts.isPrivate),
    args.is_private === undefined ? null : yesNo(args.is_private),
  )
  add(
    "Custom fields",
    null,
    args.custom_fields === undefined
      ? null
      : args.custom_fields
          .map((field) => `${positive(field.id, "custom_fields")}: ${oneLine(field.value)}`)
          .join(", "),
  )
  const watchers = await changedWatchers(run, facts, args)
  if (watchers !== undefined) changes.push(watchers)
  return changes
}

const CreateSnapshotSchema = z.object({
  project: z.object({
    id: z.number().int(),
    name: z.string(),
    identifier: z.string(),
    isPublic: z.boolean(),
  }),
  tracker: z.string().nullable(),
  assignee: z.string().nullable(),
  isPrivate: z.boolean(),
  attachments: z.array(z.string()),
  details: z.array(z.object({ label: z.string(), now: z.string(), next: z.string() })),
})

const UpdateSnapshotSchema = z.object({
  issue: IssueFactsSchema,
  changes: z.array(z.object({ label: z.string(), now: z.string(), next: z.string() })),
})

const NoteSnapshotSchema = z.object({
  issue: IssueFactsSchema,
  privateNote: z.boolean(),
})

const DeleteSnapshotSchema = z.object({
  issue: IssueFactsSchema,
  children: z.number().int(),
  spentHours: z.number().nullable(),
})

function childCount(nodes: readonly { readonly children?: readonly ChildNode[] }[]): number {
  return nodes.reduce((sum, node) => sum + 1 + childCount(node.children ?? []), 0)
}

interface ChildNode {
  readonly children?: readonly ChildNode[]
}

function issueResult(
  run: RedmineRun,
  verb: string,
  issue: RedmineIssue,
  extra: readonly string[] = [],
) {
  const facts = issueFactsOf(accessOf(run).server, issue)
  const tail = extra
    .filter((part) => part !== "")
    .map((part) => ` · ${part}`)
    .join("")
  return {
    text: `${verb} ${issueSummary(facts)}${tail}`,
    data: { issue: issueData(facts) },
  }
}

const attachmentNote = (attachments: readonly AttachmentArgument[] | undefined): string =>
  attachments === undefined || attachments.length === 0
    ? ""
    : `attachments ${attachments.map((attachment) => oneLine(attachment.filename)).join(", ")}`

const changedNote = (changes: readonly FieldChange[]): string =>
  changes.length === 0
    ? ""
    : `changed ${changes.map((change) => `${change.label} ${change.next}`).join(", ")}`

function hasUpdate(args: UpdateArguments): boolean {
  return (
    args.subject !== undefined ||
    args.description !== undefined ||
    args.notes !== undefined ||
    args.attachments !== undefined ||
    issueFieldNames.some((name) => args[name] !== undefined)
  )
}

const issueFieldNames = [
  "tracker_id",
  "status_id",
  "priority_id",
  "assigned_to_id",
  "category_id",
  "fixed_version_id",
  "parent_issue_id",
  "start_date",
  "due_date",
  "estimated_hours",
  "done_ratio",
  "is_private",
  "custom_fields",
  "add_watchers",
  "remove_watchers",
] as const

const attachmentFields = (
  attachments: readonly AttachmentArgument[] | undefined,
): ConnectorPreviewField[] =>
  attachments === undefined || attachments.length === 0
    ? []
    : [
        {
          label: "Attachments",
          value: attachments.map((entry) => oneLine(entry.filename)).join(", "),
        },
      ]

async function factsOf(run: RedmineRun, id: number): Promise<IssueFacts> {
  const shown = approvedSnapshot(UpdateSnapshotSchema, run)
  if (shown !== undefined) return shown.issue
  const access = accessOf(run)
  return issueFactsOf(access.server, await access.client.issue(id, run.signal))
}

export function issueTools(): BotConnectorToolDefinition<RedmineRun>[] {
  return [
    tool({
      name: "create_issue",
      description: `Create an issue in a Redmine project. Asks the user first. ${EMAIL_NOTE}. Attach files by the token of redmine_upload_file.`,
      parameters: {
        project: {
          type: "string",
          required: true,
          description: "The project's id or identifier.",
        },
        subject: { type: "string", required: true, description: "The issue's title." },
        description: {
          type: "string",
          description: "The text of the issue. Follow the style of the text you read in Redmine.",
        },
        ...issueFieldParameters,
        watcher_ids: { ...watcherIdsParameter, description: "User ids to watch the new issue." },
      },
      permission: "ask",
      snapshot: async (args, run) => {
        checkedSubject(args)
        const project = await accessOf(run).client.project(args.project, run.signal)
        return {
          project: {
            id: project.id,
            name: project.name,
            identifier: project.identifier,
            isPublic: project.is_public,
          },
          tracker:
            args.tracker_id === undefined
              ? null
              : await choiceName(run, "trackers", positive(args.tracker_id, "tracker_id")),
          assignee:
            args.assigned_to_id === undefined
              ? null
              : await memberName(run, project.id, positive(args.assigned_to_id, "assigned_to_id")),
          isPrivate: args.is_private === true,
          attachments: (args.attachments ?? []).map((attachment) => attachment.filename),
          details: await createDetails(run, args, project.id),
        }
      },
      preview: (args, snapshot) => {
        const shown = snapshotOf(CreateSnapshotSchema, snapshot)
        return {
          title: "Create a Redmine issue?",
          fields: [
            { label: "Subject", value: oneLine(args.subject) },
            {
              label: "Project",
              value: `${oneLine(shown.project.name)} (${shown.project.isPublic ? "public" : "private"})`,
            },
            ...(shown.tracker === null
              ? []
              : [{ label: "Tracker", value: oneLine(shown.tracker) }]),
            {
              label: "Assigned to",
              value: shown.assignee === null ? "nobody" : oneLine(shown.assignee),
            },
            { label: "Private", value: yesNo(shown.isPrivate) },
            ...(shown.attachments.length === 0
              ? []
              : [{ label: "Attachments", value: shown.attachments.map(oneLine).join(", ") }]),
            ...changeFields(shown.details),
            ...mentionFields(args.description),
            { label: "Emails", value: EMAIL_NOTE },
          ],
          ...(args.description === undefined ? {} : { body: args.description }),
        }
      },
      async recheck(_args, run) {
        const shown = shownSnapshot(CreateSnapshotSchema, run)
        const project = await accessOf(run).client.project(String(shown.project.id), run.signal)
        return project.is_public === shown.project.isPublic
          ? { proceed: true }
          : {
              proceed: false,
              reason:
                "the project's public state changed since it was shown for approval; who can see the issue changed",
            }
      },
      async execute(args, run) {
        return issueResult(
          run,
          "Created",
          await accessOf(run).client.createIssue(newIssueOf(args), run.signal),
          [attachmentNote(args.attachments)],
        )
      },
    }),
    tool({
      name: "update_issue",
      description: `Change an issue in Redmine, with or without a comment (notes). Asks the user first, then changes it only if nobody changed the issue in between. Watchers change through their own endpoints. ${EMAIL_NOTE}.`,
      parameters: {
        issue_id: { type: "integer", required: true, description: "The issue's id." },
        subject: { type: "string", description: "A new title." },
        description: { type: "string", description: "New text for the issue." },
        notes: { type: "string", description: "A comment to add with the change." },
        private_notes: { type: "boolean", description: "true makes the comment private." },
        add_watchers: {
          ...watcherIdsParameter,
          description: "User ids to start watching this issue.",
        },
        remove_watchers: {
          ...watcherIdsParameter,
          description: "User ids to stop watching this issue.",
        },
        ...issueFieldParameters,
      },
      permission: "ask",
      snapshot: async (args, run) => {
        checkedSubject(args)
        if (!hasUpdate(args)) {
          throw new Error("give at least one field to change, a note or an attachment")
        }
        const access = accessOf(run)
        const issue = await access.client.issue(positive(args.issue_id, "issue_id"), run.signal)
        const facts = issueFactsOf(access.server, issue)
        return { issue: facts, changes: await updateChanges(run, facts, args) }
      },
      preview: (args, snapshot) => {
        const shown = snapshotOf(UpdateSnapshotSchema, snapshot)
        const changed = new Set(shown.changes.map((change) => change.label))
        return {
          title: "Change this Redmine issue?",
          fields: [
            ...issueFactFields(shown.issue).filter((field) => !changed.has(field.label)),
            ...changeFields(shown.changes),
            ...(args.description === undefined
              ? []
              : [{ label: "Description", value: "replaced; the new text is below the fields" }]),
            ...(args.notes === undefined ? [] : [{ label: "Note", value: oneLine(args.notes) }]),
            ...attachmentFields(args.attachments),
            ...mentionFields(
              [args.notes, args.description].filter((entry) => entry !== undefined).join("\n"),
            ),
            { label: "Emails", value: EMAIL_NOTE },
          ],
          ...(args.description === undefined ? {} : { body: args.description }),
        }
      },
      async recheck(args, run) {
        const shown = shownSnapshot(UpdateSnapshotSchema, run)
        const access = accessOf(run)
        const issue = await access.client.issue(positive(args.issue_id, "issue_id"), run.signal)
        return issue.updated_on === shown.issue.updatedOn
          ? { proceed: true }
          : {
              proceed: false,
              reason: `the issue changed since it was shown for approval (updated ${shown.issue.updatedOn}, now ${issue.updated_on}); read it again`,
            }
      },
      async execute(args, run) {
        const access = accessOf(run)
        const id = positive(args.issue_id, "issue_id")
        const facts = await factsOf(run, id)
        const changes = await updateChanges(run, facts, args)
        const write = issueWriteOf(args)
        if (Object.keys(write).length > 0) {
          await access.client.updateIssue(id, write, run.signal)
        }
        const watchers = watcherChanges(args)
        for (const user of watchers.add) await access.client.addWatcher(id, user, run.signal)
        for (const user of watchers.remove) await access.client.removeWatcher(id, user, run.signal)
        return issueResult(run, "Changed", await access.client.issue(id, run.signal), [
          changedNote(changes),
        ])
      },
    }),
    tool({
      name: "add_note",
      description: `Write a comment (notes) on a Redmine issue, with optional attachments. Asks the user first. It does not matter if others changed the issue while it waited. ${EMAIL_NOTE}.`,
      parameters: {
        issue_id: { type: "integer", required: true, description: "The issue's id." },
        notes: { type: "string", required: true, description: "The comment's text." },
        private_notes: { type: "boolean", description: "true makes the comment private." },
        attachments: attachmentParameter,
      },
      permission: "ask",
      snapshot: async (args, run) => {
        const access = accessOf(run)
        const issue = await access.client.issue(positive(args.issue_id, "issue_id"), run.signal)
        return {
          issue: issueFactsOf(access.server, issue),
          privateNote: args.private_notes === true,
        }
      },
      preview: (args, snapshot) => {
        const shown = snapshotOf(NoteSnapshotSchema, snapshot)
        return {
          title: "Write a comment on this Redmine issue?",
          fields: [
            { label: "Issue", value: `#${shown.issue.id} ${oneLine(shown.issue.subject)}` },
            { label: "Project", value: oneLine(shown.issue.projectName) },
            { label: "Private issue", value: yesNo(shown.issue.isPrivate) },
            { label: "Private note", value: yesNo(shown.privateNote) },
            ...attachmentFields(args.attachments),
            ...mentionFields(args.notes),
            { label: "Emails", value: EMAIL_NOTE },
          ],
          body: args.notes,
        }
      },
      async recheck(args, run) {
        const shown = shownSnapshot(NoteSnapshotSchema, run)
        const access = accessOf(run)
        const issue = await access.client.issue(positive(args.issue_id, "issue_id"), run.signal)
        const facts = issueFactsOf(access.server, issue)
        if (facts.projectId !== shown.issue.projectId) {
          return {
            proceed: false,
            reason: "the issue moved to another project; who can see the note changed",
          }
        }
        return facts.isPrivate === shown.issue.isPrivate
          ? { proceed: true }
          : {
              proceed: false,
              reason: "the issue is more private or more open now; who can see the note changed",
            }
      },
      async execute(args, run) {
        const access = accessOf(run)
        const id = positive(args.issue_id, "issue_id")
        await access.client.updateIssue(
          id,
          {
            notes: args.notes,
            ...(args.private_notes === undefined ? {} : { privateNotes: args.private_notes }),
            ...(args.attachments === undefined ? {} : { uploads: uploadsOf(args.attachments) }),
          },
          run.signal,
        )
        return issueResult(run, "Wrote a comment on", await access.client.issue(id, run.signal))
      },
    }),
    tool({
      name: "delete_issue",
      description:
        "Delete a Redmine issue. Asks the user first. Redmine also deletes its child issues and all its time entries.",
      parameters: {
        issue_id: { type: "integer", required: true, description: "The issue's id." },
      },
      permission: "ask",
      snapshot: async (args, run) => {
        const access = accessOf(run)
        const issue = await access.client.issue(positive(args.issue_id, "issue_id"), run.signal)
        const facts = issueFactsOf(access.server, issue)
        return {
          issue: facts,
          children: childCount(issue.children ?? []),
          spentHours: facts.totalSpentHours,
        }
      },
      preview: (_args, snapshot) => {
        const shown = snapshotOf(DeleteSnapshotSchema, snapshot)
        return {
          title: "Delete this Redmine issue?",
          fields: [
            ...issueFactFields(shown.issue),
            { label: "Child issues (also deleted)", value: String(shown.children) },
            {
              label: "Total spent hours (also deleted)",
              value: shown.spentHours === null ? "unknown" : String(shown.spentHours),
            },
          ],
        }
      },
      async recheck(args, run) {
        const shown = shownSnapshot(DeleteSnapshotSchema, run)
        const access = accessOf(run)
        const issue = await access.client.issue(positive(args.issue_id, "issue_id"), run.signal)
        return issue.updated_on === shown.issue.updatedOn
          ? { proceed: true }
          : {
              proceed: false,
              reason: `the issue changed since it was shown for approval (updated ${shown.issue.updatedOn}, now ${issue.updated_on}); read it again`,
            }
      },
      async execute(args, run) {
        const access = accessOf(run)
        const id = positive(args.issue_id, "issue_id")
        const issue = await access.client.issue(id, run.signal)
        await access.client.deleteIssue(id, run.signal)
        return issueResult(run, "Deleted", issue)
      },
    }),
  ]
}
