import type { BotConnectorToolDefinition, ConnectorJson } from "@loutres/dsh-bot-core"
import { oneLine, untrusted } from "@loutres/dsh-bot-mail"
import { accessOf, type RedmineRun } from "../access"
import { issueFactsOf } from "../model/facts"
import { SEARCH_TYPES, searchTypeOf } from "../model/search"
import {
  attachmentData,
  attachmentLine,
  fittedBody,
  issueData,
  issueLine,
  journalLine,
  moreText,
  paginationData,
  projectData,
  projectLine,
  projectStatusText,
  timeEntryData,
} from "../model/text"
import { issueUrl, projectUrl, wikiUrl } from "../model/urls"
import { wikiTitle } from "../model/wiki-title"
import type {
  RedmineIssue,
  RedmineProject,
  RedmineSearchResult,
  RedmineTimeEntry,
  RedmineVersion,
  RedmineWikiPage,
  RedmineWikiSummary,
} from "../redmine/answers"
import type { Choice, RedminePage } from "../redmine/client"
import {
  DOCUMENT_RESULT_CHARS,
  date,
  LIST_RESULT_CHARS,
  optionalProjectParameter,
  pageOf,
  pageParameters,
  positive,
  projectParameter,
  textOffsetParameter,
  tool,
  UNTRUSTED,
} from "./kit"

const CHOICE_GROUPS = ["trackers", "statuses", "priorities", "activities", "categories"] as const

const ISSUE_SORT = "For example updated_on:desc, created_on:asc, priority:desc or id:asc."

const linkOf = (server: string, url: string): string => {
  try {
    const parsed = new URL(url, `${server}/`)
    return `${server}${parsed.pathname}${parsed.search}`
  } catch {
    throw new Error("Redmine's search result has a link that is not a URL")
  }
}

const snippetOf = (description: string | null | undefined) =>
  oneLine((description ?? "").replace(/<\/?b>/g, "**"))

function searchData(server: string, result: RedmineSearchResult): ConnectorJson {
  return {
    id: result.id,
    title: result.title,
    type: searchTypeOf(result.type),
    url: linkOf(server, result.url),
    ...(result.description === undefined || result.description === null
      ? {}
      : { description: snippetOf(result.description) }),
  }
}

function searchLine(server: string, result: RedmineSearchResult): string {
  const snippet = snippetOf(result.description)
  const tail = snippet === "" ? "" : `: ${snippet}`
  return `- [${searchTypeOf(result.type)}] ${oneLine(result.title)} · ${linkOf(server, result.url)}${tail}`
}

function versionLine(version: RedmineVersion): string {
  const parts = [
    oneLine(version.name),
    ...(version.status === undefined || version.status === null ? [] : [version.status]),
    ...(version.due_date === undefined || version.due_date === null
      ? []
      : [`due ${version.due_date}`]),
    ...(version.description === undefined ||
    version.description === null ||
    version.description === ""
      ? []
      : [oneLine(version.description)]),
  ]
  return `- ${parts.join(" · ")}`
}

function timeEntryLine(entry: RedmineTimeEntry): string {
  const parts = [
    `#${entry.id}`,
    `${entry.hours} h on ${entry.spent_on}`,
    oneLine(entry.user.name),
    oneLine(entry.project.name),
    ...(entry.issue === undefined ? [] : [`issue #${entry.issue.id}`]),
    ...(entry.activity === undefined ? [] : [oneLine(entry.activity.name)]),
    ...(entry.comments === undefined || entry.comments === null || entry.comments === ""
      ? []
      : [entry.comments]),
  ]
  return `- ${parts.join(" · ")}`
}

function choiceLine(choice: Choice): string {
  switch (choice.kind) {
    case "tracker":
      return `- ${choice.id} ${oneLine(choice.name)}`
    case "status":
      return `- ${choice.id} ${oneLine(choice.name)}${choice.isClosed === true ? " (closed)" : ""}`
    case "priority":
    case "activity":
      return `- ${choice.id} ${oneLine(choice.name)}${choice.isDefault === true ? " (default)" : ""}${choice.active === false ? " (inactive)" : ""}`
    case "category":
      return `- ${choice.id} ${oneLine(choice.name)}${choice.project === undefined ? "" : ` · project ${oneLine(choice.project)}`}${choice.assignedTo === undefined ? "" : ` · assigned to ${oneLine(choice.assignedTo)}`}`
  }
}

function choiceData(choice: Choice): ConnectorJson {
  switch (choice.kind) {
    case "tracker":
      return { kind: choice.kind, id: choice.id, name: choice.name }
    case "status":
      return {
        kind: choice.kind,
        id: choice.id,
        name: choice.name,
        ...(choice.isClosed === undefined ? {} : { isClosed: choice.isClosed }),
      }
    case "priority":
    case "activity":
      return {
        kind: choice.kind,
        id: choice.id,
        name: choice.name,
        ...(choice.isDefault === undefined ? {} : { isDefault: choice.isDefault }),
        ...(choice.active === undefined ? {} : { active: choice.active }),
      }
    case "category":
      return {
        kind: choice.kind,
        id: choice.id,
        name: choice.name,
        ...(choice.project === undefined ? {} : { project: choice.project }),
        ...(choice.assignedTo === undefined ? {} : { assignedTo: choice.assignedTo }),
      }
  }
}

function wikiSummaryData(
  server: string,
  project: RedmineProject,
  page: RedmineWikiSummary,
): ConnectorJson {
  return {
    project: { id: project.id, name: project.name },
    title: page.title,
    version: page.version,
    url: wikiUrl(server, project.identifier, page.title),
    ...(page.parent === undefined ? {} : { parent: page.parent.title }),
    updatedOn: page.updated_on,
  }
}

function wikiSummaryLine(server: string, identifier: string, page: RedmineWikiSummary): string {
  const parent = page.parent === undefined ? "" : ` · under ${oneLine(page.parent.title)}`
  return `- ${oneLine(page.title)} · version ${page.version}${parent} · updated ${page.updated_on} · ${wikiUrl(server, identifier, page.title)}`
}

function listText(
  label: string,
  lines: readonly string[],
  empty: string,
  page: RedminePage<unknown>,
): string {
  if (lines.length === 0) return empty
  return `${untrusted(label, lines.join("\n"))}\n${moreText(page, lines.length)}`
}

export function readingTools(): BotConnectorToolDefinition<RedmineRun>[] {
  return [
    tool({
      name: "search",
      description: `Search Redmine by words. It finds issues, wiki pages and projects this account can read, and can search only in one project. ${UNTRUSTED}`,
      parameters: {
        query: { type: "string", required: true, description: "The words to find." },
        project: optionalProjectParameter,
        type: {
          type: "string",
          enum: SEARCH_TYPES,
          description: "Only this kind of result. Without it, Redmine searches all kinds.",
        },
        open_issues: { type: "boolean", description: "Only issues that are open." },
        titles_only: { type: "boolean", description: "Only titles, not the text." },
        ...pageParameters,
      },
      permission: "allow",
      readOnly: true,
      maxResultChars: LIST_RESULT_CHARS,
      preview: (args) => ({
        title: "Search Redmine?",
        fields: [{ label: "Query", value: args.query }],
      }),
      async execute(args, run) {
        const access = accessOf(run)
        const found = await access.client.search(
          {
            query: args.query,
            ...(args.project === undefined ? {} : { project: args.project }),
            ...(args.type === undefined ? {} : { type: args.type }),
            ...(args.open_issues === undefined ? {} : { openIssues: args.open_issues }),
            ...(args.titles_only === undefined ? {} : { titlesOnly: args.titles_only }),
            ...pageOf(args),
          },
          run.signal,
        )
        return {
          text: listText(
            "Redmine search results",
            found.items.map((result) => searchLine(access.server, result)),
            "No results.",
            found,
          ),
          data: {
            results: found.items.map((result) => searchData(access.server, result)),
            pagination: paginationData(found),
          },
        }
      },
    }),
    tool({
      name: "list_issues",
      description: `List Redmine issues, newest change first unless sort says otherwise. Filter by project, status, assignee, author, tracker, version, parent or the last change. ${UNTRUSTED}`,
      parameters: {
        project: { type: "string", description: "Only this project's issues." },
        status: {
          type: "string",
          description: "open (default), closed, all, or a status id.",
        },
        assignee: {
          type: "string",
          description: "me, a user id, or !* for issues with nobody assigned.",
        },
        author: { type: "string", description: "me or a user id." },
        tracker: { type: "integer", description: "A tracker id." },
        version: { type: "integer", description: "A version id." },
        parent: {
          type: "string",
          description: "A parent issue id, or !* for issues with no parent.",
        },
        updated_from: {
          type: "string",
          description: "Only issues changed on or after this date (YYYY-MM-DD).",
        },
        sort: { type: "string", description: ISSUE_SORT },
        ...pageParameters,
      },
      permission: "allow",
      readOnly: true,
      maxResultChars: LIST_RESULT_CHARS,
      preview: (args) => ({
        title: "List Redmine issues?",
        fields: [
          { label: "Project", value: args.project ?? "all" },
          { label: "Status", value: args.status ?? "open" },
        ],
      }),
      async execute(args, run) {
        const access = accessOf(run)
        const status = args.status === "all" ? "*" : args.status
        const found = await access.client.issues(
          {
            ...(args.project === undefined ? {} : { project: args.project }),
            ...(status === undefined ? {} : { status }),
            ...(args.assignee === undefined ? {} : { assignee: args.assignee }),
            ...(args.author === undefined ? {} : { author: args.author }),
            ...(args.tracker === undefined ? {} : { tracker: positive(args.tracker, "tracker") }),
            ...(args.version === undefined ? {} : { version: positive(args.version, "version") }),
            ...(args.parent === undefined ? {} : { parent: args.parent }),
            ...(args.updated_from === undefined
              ? {}
              : { updatedFrom: date(args.updated_from, "updated_from") }),
            ...(args.sort === undefined ? {} : { sort: args.sort }),
            ...pageOf(args),
          },
          run.signal,
        )
        return {
          text: listText(
            "Redmine issues",
            found.items.map((issue) => issueLine(access.server, issue)),
            "No issues.",
            found,
          ),
          data: {
            issues: found.items.map((issue) => issueData(issueFactsOf(access.server, issue))),
            pagination: paginationData(found),
          },
        }
      },
    }),
    tool({
      name: "get_issue",
      description: `Read one Redmine issue: its fields, description, comments, attachments, children, relations, watchers and the statuses it may move to. A long description or set of comments comes in parts: call again with the offset it gives. ${UNTRUSTED}`,
      parameters: {
        issue_id: { type: "integer", required: true, description: "The issue's id." },
        offset: textOffsetParameter,
      },
      permission: "allow",
      readOnly: true,
      maxResultChars: DOCUMENT_RESULT_CHARS,
      preview: (args) => ({
        title: "Read this Redmine issue?",
        fields: [{ label: "Issue", value: String(args.issue_id) }],
      }),
      async execute(args, run) {
        const access = accessOf(run)
        const issue = await access.client.issue(positive(args.issue_id, "issue_id"), run.signal)
        const offset = args.offset ?? 0
        const view = issueText(access.server, issue, offset)
        return {
          text: view.text,
          data: issueResult(access.server, issue, offset, view.shown),
        }
      },
    }),
    tool({
      name: "list_projects",
      description: `List the Redmine projects this account can read, with the project's id, identifier, status and whether it is public. ${UNTRUSTED}`,
      parameters: { ...pageParameters },
      permission: "allow",
      readOnly: true,
      maxResultChars: LIST_RESULT_CHARS,
      preview: () => ({ title: "List the Redmine projects?", fields: [] }),
      async execute(args, run) {
        const access = accessOf(run)
        const found = await access.client.projects(pageOf(args), run.signal)
        return {
          text: listText(
            "Redmine projects",
            found.items.map((project) => projectLine(access.server, project)),
            "No projects.",
            found,
          ),
          data: {
            projects: found.items.map((project) => projectData(access.server, project)),
            pagination: paginationData(found),
          },
        }
      },
    }),
    tool({
      name: "get_project",
      description: `Read one Redmine project: its name, identifier, status, description, trackers, issue categories, modules, time entry activities and custom fields. ${UNTRUSTED}`,
      parameters: { project: projectParameter },
      permission: "allow",
      readOnly: true,
      maxResultChars: LIST_RESULT_CHARS,
      preview: (args) => ({
        title: "Read this Redmine project?",
        fields: [{ label: "Project", value: args.project }],
      }),
      async execute(args, run) {
        const access = accessOf(run)
        const project = await access.client.project(args.project, run.signal)
        return {
          text: projectText(access.server, project),
          data: projectResult(access.server, project),
        }
      },
    }),
    tool({
      name: "list_members",
      description: `List the members of a Redmine project: the people and groups that can be assigned issues, with their user id and roles. ${UNTRUSTED}`,
      parameters: { project: projectParameter, ...pageParameters },
      permission: "allow",
      readOnly: true,
      maxResultChars: LIST_RESULT_CHARS,
      preview: (args) => ({
        title: "List this project's members?",
        fields: [{ label: "Project", value: args.project }],
      }),
      async execute(args, run) {
        const access = accessOf(run)
        const found = await access.client.memberships(args.project, pageOf(args), run.signal)
        return {
          text: listText(
            "Redmine project members",
            found.items.map((membership) => {
              const who =
                membership.user !== undefined
                  ? `user ${membership.user.id} ${oneLine(membership.user.name)}`
                  : membership.group !== undefined
                    ? `group ${membership.group.id} ${oneLine(membership.group.name)}`
                    : "unknown member"
              const roles = membership.roles.map((role) => oneLine(role.name)).join(", ")
              return `- ${who} · roles ${roles}`
            }),
            "No members.",
            found,
          ),
          data: {
            memberships: found.items.map((membership) => ({
              id: membership.id,
              project: { id: membership.project.id, name: membership.project.name },
              ...(membership.user === undefined
                ? {}
                : { user: { id: membership.user.id, name: membership.user.name } }),
              ...(membership.group === undefined
                ? {}
                : { group: { id: membership.group.id, name: membership.group.name } }),
              roles: membership.roles.map((role) => ({ id: role.id, name: role.name })),
            })),
            pagination: paginationData(found),
          },
        }
      },
    }),
    tool({
      name: "list_versions",
      description: `List the versions (milestones) of a Redmine project, with their status, due date and description. ${UNTRUSTED}`,
      parameters: { project: projectParameter },
      permission: "allow",
      readOnly: true,
      maxResultChars: LIST_RESULT_CHARS,
      preview: (args) => ({
        title: "List this project's versions?",
        fields: [{ label: "Project", value: args.project }],
      }),
      async execute(args, run) {
        const access = accessOf(run)
        const found = await access.client.versions(args.project, run.signal)
        return {
          text:
            found.length === 0
              ? "No versions."
              : untrusted("Redmine project versions", found.map(versionLine).join("\n")),
          data: {
            versions: found.map((version) => ({
              id: version.id,
              name: version.name,
              status: version.status ?? null,
              dueDate: version.due_date ?? null,
              sharing: version.sharing ?? null,
              ...(version.project === undefined
                ? {}
                : { project: { id: version.project.id, name: version.project.name } }),
              ...(version.description === undefined || version.description === null
                ? {}
                : { description: version.description }),
            })),
          },
        }
      },
    }),
    tool({
      name: "list_choices",
      description: `List the values a new or changed Redmine issue or time entry can use: trackers, statuses, priorities, time entry activities, or a project's issue categories. ${UNTRUSTED}`,
      parameters: {
        kind: {
          type: "string",
          required: true,
          enum: CHOICE_GROUPS,
          description: "Which list to read.",
        },
        project: {
          type: "string",
          description: "The project's id or identifier. It is needed for categories.",
        },
      },
      permission: "allow",
      readOnly: true,
      maxResultChars: LIST_RESULT_CHARS,
      preview: (args) => ({
        title: "List Redmine choices?",
        fields: [{ label: "Kind", value: args.kind }],
      }),
      async execute(args, run) {
        const access = accessOf(run)
        const choices = await access.client.choices(args.kind, args.project, run.signal)
        return {
          text:
            choices.length === 0
              ? "No choices."
              : untrusted(`Redmine ${args.kind}`, choices.map(choiceLine).join("\n")),
          data: { kind: args.kind, choices: choices.map(choiceData) },
        }
      },
    }),
    tool({
      name: "list_time_entries",
      description: `List Redmine time entries. Without user it lists this account's own entries; filter by project, issue or a date range. ${UNTRUSTED}`,
      parameters: {
        user: { type: "string", description: "me (default) or a user id." },
        project: { type: "string", description: "Only this project's entries." },
        issue: { type: "integer", description: "Only this issue's entries." },
        from: { type: "string", description: "The first day (YYYY-MM-DD)." },
        to: { type: "string", description: "The last day (YYYY-MM-DD)." },
        ...pageParameters,
      },
      permission: "allow",
      readOnly: true,
      maxResultChars: LIST_RESULT_CHARS,
      preview: () => ({ title: "List Redmine time entries?", fields: [] }),
      async execute(args, run) {
        const access = accessOf(run)
        const found = await access.client.timeEntries(
          {
            ...(args.user === undefined ? {} : { user: args.user }),
            ...(args.project === undefined ? {} : { project: args.project }),
            ...(args.issue === undefined ? {} : { issue: positive(args.issue, "issue") }),
            ...(args.from === undefined ? {} : { from: date(args.from, "from") }),
            ...(args.to === undefined ? {} : { to: date(args.to, "to") }),
            ...pageOf(args),
          },
          run.signal,
        )
        return {
          text: listText(
            "Redmine time entries",
            found.items.map(timeEntryLine),
            "No time entries.",
            found,
          ),
          data: {
            timeEntries: found.items.map(timeEntryData),
            pagination: paginationData(found),
          },
        }
      },
    }),
    tool({
      name: "list_wiki_pages",
      description: `List the wiki pages of a Redmine project, with their title, version, parent and link. ${UNTRUSTED}`,
      parameters: { project: projectParameter, ...pageParameters },
      permission: "allow",
      readOnly: true,
      maxResultChars: LIST_RESULT_CHARS,
      preview: (args) => ({
        title: "List this project's wiki pages?",
        fields: [{ label: "Project", value: args.project }],
      }),
      async execute(args, run) {
        const access = accessOf(run)
        const page = pageOf(args)
        const project = await access.client.project(args.project, run.signal)
        const pages = await access.client.wikiPages(project.identifier, run.signal)
        const shown = pages.slice(page.offset, page.offset + page.limit)
        const paged = {
          items: shown,
          total: pages.length,
          offset: page.offset,
          limit: page.limit,
        }
        return {
          text: listText(
            "Redmine wiki pages",
            shown.map((entry) => wikiSummaryLine(access.server, project.identifier, entry)),
            pages.length === 0 ? "No wiki pages." : "No wiki pages at this offset.",
            paged,
          ),
          data: {
            pages: shown.map((entry) => wikiSummaryData(access.server, project, entry)),
            pagination: paginationData(paged),
          },
        }
      },
    }),
    tool({
      name: "get_wiki_page",
      description: `Read one Redmine wiki page: its text, version, author, comments, parent and attachments. A long text comes in parts: call again with the offset it gives. ${UNTRUSTED}`,
      parameters: {
        project: projectParameter,
        title: { type: "string", required: true, description: "The page's title." },
        offset: textOffsetParameter,
      },
      permission: "allow",
      readOnly: true,
      maxResultChars: DOCUMENT_RESULT_CHARS,
      preview: (args) => ({
        title: "Read this Redmine wiki page?",
        fields: [
          { label: "Project", value: args.project },
          { label: "Title", value: args.title },
        ],
      }),
      async execute(args, run) {
        const access = accessOf(run)
        const title = wikiTitle(args.title)
        const project = await access.client.project(args.project, run.signal)
        const page = await access.client.wikiPage(project.identifier, title, run.signal)
        const offset = args.offset ?? 0
        const view = wikiText(access.server, project, page, offset)
        return {
          text: view.text,
          data: wikiResult(access.server, project, page, offset, view.shown),
        }
      },
    }),
  ]
}

function issueHeader(server: string, issue: RedmineIssue): string[] {
  const lines = [
    `Issue #${issue.id}: ${oneLine(issue.subject)}`,
    `Project: ${oneLine(issue.project.name)} (id ${issue.project.id})`,
  ]
  if (issue.tracker !== undefined) lines.push(`Tracker: ${oneLine(issue.tracker.name)}`)
  if (issue.status !== undefined) {
    const closed =
      issue.status.is_closed === undefined ? "" : issue.status.is_closed ? " (closed)" : " (open)"
    lines.push(`Status: ${oneLine(issue.status.name)}${closed}`)
  }
  if (issue.priority !== undefined) lines.push(`Priority: ${oneLine(issue.priority.name)}`)
  lines.push(
    `Assigned to: ${issue.assigned_to === undefined ? "nobody" : oneLine(issue.assigned_to.name)}`,
  )
  lines.push(`Private: ${issue.is_private === true ? "yes" : "no"}`)
  if (issue.fixed_version !== undefined) {
    lines.push(`Version: ${oneLine(issue.fixed_version.name)}`)
  }
  if (issue.category !== undefined) lines.push(`Category: ${oneLine(issue.category.name)}`)
  lines.push(`Updated: ${issue.updated_on}`)
  lines.push(`URL: ${issueUrl(server, issue.id)}`)
  return lines
}

function issueSuffix(server: string, issue: RedmineIssue): string[] {
  const lines: string[] = []
  const attachments = issue.attachments ?? []
  if (attachments.length > 0) {
    lines.push("Attachments:", ...attachments.map((entry) => attachmentLine(server, entry)))
  }
  const children = issue.children ?? []
  if (children.length > 0) {
    lines.push("Children:", ...children.map((child) => `- #${child.id} ${oneLine(child.subject)}`))
  }
  const relations = issue.relations ?? []
  if (relations.length > 0) {
    lines.push(
      "Relations:",
      ...relations.map(
        (relation) => `- ${relation.relation_type} ${relation.issue_id} -> ${relation.issue_to_id}`,
      ),
    )
  }
  const watchers = issue.watchers ?? []
  if (watchers.length > 0) {
    lines.push(`Watchers: ${watchers.map((watcher) => oneLine(watcher.name)).join(", ")}`)
  }
  const allowed = issue.allowed_statuses ?? []
  if (allowed.length > 0) {
    lines.push(`Allowed statuses: ${allowed.map((status) => oneLine(status.name)).join(", ")}`)
  }
  return lines
}

function issueBodyText(issue: RedmineIssue): string {
  const notes = (issue.journals ?? [])
    .filter((journal) => (journal.notes ?? "").trim() !== "")
    .map(journalLine)
  return [issue.description ?? "", ...notes].join("\n\n")
}

function issueText(
  server: string,
  issue: RedmineIssue,
  offset: number,
): { readonly text: string; readonly shown: number } {
  const header = issueHeader(server, issue).join("\n")
  const suffixLines = issueSuffix(server, issue)
  const suffix = suffixLines.length === 0 ? "" : suffixLines.join("\n")
  const body = issueBodyText(issue)
  const room = DOCUMENT_RESULT_CHARS - header.length - suffix.length - 4
  const fitted = fittedBody(
    `Redmine issue #${issue.id}`,
    body,
    offset,
    room,
    (next) => `call redmine_get_issue again with offset ${next}`,
  )
  return {
    text: [header, fitted.text, ...(suffix === "" ? [] : [suffix])].join("\n"),
    shown: fitted.shown,
  }
}

function issueResult(
  server: string,
  issue: RedmineIssue,
  offset: number,
  shown: number,
): ConnectorJson {
  const body = issueBodyText(issue)
  return {
    issue: issueData(issueFactsOf(server, issue)),
    text: { offset, shown, total: body.length },
    attachments: (issue.attachments ?? []).map((entry) => attachmentData(server, entry)),
    journals: (issue.journals ?? []).map((journal) => ({
      id: journal.id,
      ...(journal.user === undefined ? {} : { by: journal.user.name }),
      notes: journal.notes ?? "",
      createdAt: journal.created_on,
      private: journal.private_notes === true,
    })),
    children: (issue.children ?? []).map((child) => ({
      id: child.id,
      subject: child.subject,
    })),
    relations: (issue.relations ?? []).map((relation) => ({
      id: relation.id,
      from: relation.issue_id,
      to: relation.issue_to_id,
      type: relation.relation_type,
    })),
    watchers:
      issue.watchers === undefined
        ? null
        : issue.watchers.map((watcher) => ({ id: watcher.id, name: watcher.name })),
    allowedStatuses: (issue.allowed_statuses ?? []).map((status) => ({
      id: status.id,
      name: status.name,
      ...(status.is_closed === undefined ? {} : { isClosed: status.is_closed }),
    })),
  }
}

function projectText(server: string, project: RedmineProject): string {
  const lines = [
    `Project ${project.id}: ${oneLine(project.name)}`,
    `Identifier: ${project.identifier}`,
    `Status: ${projectStatusText(project.status)}`,
    `Public: ${project.is_public ? "yes" : "no"}`,
    ...(project.parent === undefined
      ? []
      : [`Parent: ${oneLine(project.parent.name)} (id ${project.parent.id})`]),
    `URL: ${projectUrl(server, project.identifier)}`,
  ]
  const description = project.description ?? ""
  if (description !== "") {
    lines.push(untrusted(`Redmine project ${project.id} description`, description))
  }
  const trackers = project.trackers ?? []
  if (trackers.length > 0) {
    lines.push(`Trackers: ${trackers.map((tracker) => oneLine(tracker.name)).join(", ")}`)
  }
  const categories = project.issue_categories ?? []
  if (categories.length > 0) {
    lines.push(`Categories: ${categories.map((category) => oneLine(category.name)).join(", ")}`)
  }
  const modules = project.enabled_modules ?? []
  if (modules.length > 0) {
    lines.push(`Modules: ${modules.map((module) => module.name).join(", ")}`)
  }
  const activities = project.time_entry_activities ?? []
  if (activities.length > 0) {
    lines.push(
      `Time entry activities: ${activities.map((activity) => oneLine(activity.name)).join(", ")}`,
    )
  }
  const fields = project.issue_custom_fields ?? []
  if (fields.length > 0) {
    lines.push(`Issue custom fields: ${fields.map((field) => oneLine(field.name)).join(", ")}`)
  }
  return lines.join("\n")
}

function projectResult(server: string, project: RedmineProject): ConnectorJson {
  return {
    project: projectData(server, project),
    ...(project.description === undefined || project.description === null
      ? {}
      : { description: project.description }),
    trackers: (project.trackers ?? []).map((tracker) => ({
      id: tracker.id,
      name: tracker.name,
    })),
    categories: (project.issue_categories ?? []).map((category) => ({
      id: category.id,
      name: category.name,
    })),
    modules: (project.enabled_modules ?? []).map((module) => module.name),
    activities: (project.time_entry_activities ?? []).map((activity) => ({
      id: activity.id,
      name: activity.name,
    })),
    customFields: (project.issue_custom_fields ?? []).map((field) => ({
      id: field.id,
      name: field.name,
    })),
  }
}

function wikiText(
  server: string,
  project: RedmineProject,
  page: RedmineWikiPage,
  offset: number,
): { readonly text: string; readonly shown: number } {
  const lines = [
    `Wiki page: ${oneLine(page.title)}`,
    `Project: ${oneLine(project.name)} (${project.identifier})`,
    `Version: ${page.version}`,
    ...(page.parent === undefined ? [] : [`Parent: ${oneLine(page.parent.title)}`]),
    ...(page.author === undefined ? [] : [`Author: ${oneLine(page.author.name)}`]),
    ...(page.comments === undefined || page.comments === null || page.comments === ""
      ? []
      : [`Change comment: ${oneLine(page.comments)}`]),
    `Updated: ${page.updated_on}`,
    `URL: ${wikiUrl(server, project.identifier, page.title)}`,
  ]
  const attachments = page.attachments ?? []
  const suffix =
    attachments.length === 0
      ? ""
      : ["Attachments:", ...attachments.map((entry) => attachmentLine(server, entry))].join("\n")
  const body = page.text
  const header = lines.join("\n")
  const room = DOCUMENT_RESULT_CHARS - header.length - suffix.length - 4
  const fitted = fittedBody(
    `Redmine wiki page ${page.title}`,
    body,
    offset,
    room,
    (next) => `call redmine_get_wiki_page again with offset ${next}`,
  )
  return {
    text: [header, fitted.text, ...(suffix === "" ? [] : [suffix])].join("\n"),
    shown: fitted.shown,
  }
}

function wikiResult(
  server: string,
  project: RedmineProject,
  page: RedmineWikiPage,
  offset: number,
  shown: number,
): ConnectorJson {
  return {
    page: {
      project: { id: project.id, name: project.name },
      title: page.title,
      version: page.version,
      url: wikiUrl(server, project.identifier, page.title),
      ...(page.parent === undefined ? {} : { parent: page.parent.title }),
      updatedOn: page.updated_on,
    },
    text: { offset, shown, total: page.text.length },
    attachments: (page.attachments ?? []).map((entry) => attachmentData(server, entry)),
  }
}
