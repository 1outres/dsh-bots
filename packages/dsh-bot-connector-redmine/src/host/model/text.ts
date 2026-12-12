import type { ConnectorJson } from "@loutres/dsh-bot-core"
import { oneLine, untrusted } from "@loutres/dsh-bot-mail"
import type {
  RedmineAttachment,
  RedmineIssue,
  RedmineJournal,
  RedmineProject,
  RedmineTimeEntry,
} from "../redmine/answers"
import type { RedminePage } from "../redmine/client"
import { type IssueFacts, issueFactsOf } from "./facts"
import { attachmentUrl, projectUrl } from "./urls"

export type JsonObject = { readonly [key: string]: ConnectorJson }

export function issueData(facts: IssueFacts): JsonObject {
  return {
    id: facts.id,
    subject: facts.subject,
    url: facts.url,
    project: { id: facts.projectId, name: facts.projectName },
    ...(facts.tracker === null
      ? {}
      : { tracker: { id: facts.tracker.id, name: facts.tracker.name } }),
    ...(facts.status === null
      ? {}
      : {
          status: {
            id: facts.status.id,
            name: facts.status.name,
            ...(facts.status.isClosed === null ? {} : { isClosed: facts.status.isClosed }),
          },
        }),
    ...(facts.priority === null
      ? {}
      : { priority: { id: facts.priority.id, name: facts.priority.name } }),
    ...(facts.assignee === null
      ? {}
      : { assignedTo: { id: facts.assignee.id, name: facts.assignee.name } }),
    isPrivate: facts.isPrivate,
    updatedOn: facts.updatedOn,
  }
}

export function issueSummary(facts: IssueFacts): string {
  const parts = [
    `#${facts.id}`,
    oneLine(facts.subject),
    `project ${oneLine(facts.projectName)}`,
    ...(facts.tracker === null ? [] : [`tracker ${oneLine(facts.tracker.name)}`]),
    ...(facts.status === null ? [] : [`status ${oneLine(facts.status.name)}`]),
    ...(facts.assignee === null ? [] : [`assigned to ${oneLine(facts.assignee.name)}`]),
    ...(facts.isPrivate ? ["private"] : []),
    facts.url,
  ]
  return parts.join(" · ")
}

export function issueLine(server: string, issue: RedmineIssue): string {
  return `- ${issueSummary(issueFactsOf(server, issue))}`
}

export function timeEntryData(entry: RedmineTimeEntry): JsonObject {
  return {
    id: entry.id,
    project: { id: entry.project.id, name: entry.project.name },
    ...(entry.issue === undefined ? {} : { issue: entry.issue.id }),
    user: { id: entry.user.id, name: entry.user.name },
    ...(entry.activity === undefined
      ? {}
      : { activity: { id: entry.activity.id, name: entry.activity.name } }),
    hours: entry.hours,
    spentOn: entry.spent_on,
    ...(entry.comments === undefined || entry.comments === null
      ? {}
      : { comments: entry.comments }),
    updatedOn: entry.updated_on,
  }
}

export function projectData(server: string, project: RedmineProject): JsonObject {
  return {
    id: project.id,
    name: project.name,
    identifier: project.identifier,
    url: projectUrl(server, project.identifier),
    status: project.status,
    isPublic: project.is_public,
    ...(project.parent === undefined
      ? {}
      : { parent: { id: project.parent.id, name: project.parent.name } }),
  }
}

export function projectStatusText(status: number): string {
  switch (status) {
    case 1:
      return "active"
    case 5:
      return "closed"
    case 9:
      return "archived"
    default:
      return `status ${status}`
  }
}

export function projectLine(server: string, project: RedmineProject): string {
  const parts = [
    oneLine(project.name),
    `identifier ${project.identifier}`,
    projectStatusText(project.status),
    project.is_public ? "public" : "private",
    `id ${project.id}`,
    projectUrl(server, project.identifier),
  ]
  return `- ${parts.join(" · ")}`
}

export function attachmentData(server: string, attachment: RedmineAttachment): JsonObject {
  return {
    id: attachment.id,
    filename: attachment.filename,
    size: attachment.filesize,
    contentType: attachment.content_type ?? null,
    url: attachmentUrl(server, attachment.id),
  }
}

export function attachmentLine(server: string, attachment: RedmineAttachment): string {
  const author = attachment.author === undefined ? "" : ` by ${oneLine(attachment.author.name)}`
  return `- ${attachment.id} ${oneLine(attachment.filename)} (${attachment.content_type ?? "unknown type"}, ${attachment.filesize} bytes)${author} ${attachmentUrl(server, attachment.id)}`
}

export function journalLine(journal: RedmineJournal): string {
  const author = journal.user === undefined ? "someone" : oneLine(journal.user.name)
  const privateNote = journal.private_notes === true ? " (private note)" : ""
  return `--- Comment by ${author} at ${journal.created_on}${privateNote} ---\n${journal.notes ?? ""}`
}

export function paginationData(page: RedminePage<unknown>): ConnectorJson {
  return {
    offset: page.offset,
    limit: page.limit,
    total: page.total,
  }
}

export function moreText(page: RedminePage<unknown>, shown: number): string {
  if (page.total === 0) return "Shown none."
  const next = page.offset + shown
  return next < page.total
    ? `Shown ${page.offset + 1}-${next} of ${page.total}; call again with offset ${next} for more.`
    : `Shown ${page.offset + 1}-${next} of ${page.total}.`
}

export interface FittedBody {
  readonly text: string
  readonly shown: number
}

const NOTE_ROOM = 160

export function fittedBody(
  label: string,
  body: string,
  offset: number,
  room: number,
  again: (next: number) => string,
): FittedBody {
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > body.length) {
    throw new Error(`offset must be from 0 to ${body.length}, the length of the text`)
  }
  const space = room - untrusted(label, "").length - NOTE_ROOM
  if (space < 1) throw new Error("the result has no room for the text")
  const part = body.slice(offset, offset + space)
  const next = offset + part.length
  const framed = untrusted(label, part)
  return {
    text:
      next < body.length
        ? `${framed}\n[${body.length - next} more characters: ${again(next)}]`
        : framed,
    shown: part.length,
  }
}
