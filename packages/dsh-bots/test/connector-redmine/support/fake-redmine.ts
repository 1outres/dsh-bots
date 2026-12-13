import { createServer, type IncomingMessage, type ServerResponse } from "node:http"
import type { AddressInfo } from "node:net"

export interface FakeUser {
  readonly id: number
  readonly login: string
  readonly firstname: string
  readonly lastname: string
  mail: string
  hideMail: boolean
  readonly admin: boolean
  readonly apiKey: string
}

export interface FakeProject {
  readonly id: number
  readonly identifier: string
  name: string
  description: string
  status: number
  isPublic: boolean
  parentId: number | null
  readonly trackerIds: readonly number[]
  readonly enabledModules: readonly string[]
  issueCustomFields: readonly { readonly id: number; readonly name: string }[]
}

export interface FakeJournal {
  readonly id: number
  readonly userId: number
  notes: string
  readonly createdOn: string
  updatedOn: string
  privateNotes: boolean
}

export interface FakeAttachment {
  readonly id: number
  filename: string
  filesize: number
  contentType: string
  description: string
  readonly authorId: number
  readonly createdOn: string
  data?: Uint8Array
}

export interface FakeIssue {
  readonly id: number
  readonly projectId: number
  trackerId: number
  statusId: number
  priorityId: number
  readonly authorId: number
  assignedToId: number | null
  categoryId: number | null
  fixedVersionId: number | null
  parentId: number | null
  subject: string
  description: string
  isPrivate: boolean
  doneRatio: number
  estimatedHours: number | null
  watchers: number[]
  customFields: readonly { readonly id: number; readonly value: string }[]
  readonly createdOn: string
  updatedOn: string
  readonly journals: FakeJournal[]
  readonly attachments: FakeAttachment[]
}

export interface FakeTimeEntry {
  readonly id: number
  readonly projectId: number
  readonly issueId: number | null
  readonly userId: number
  readonly activityId: number
  hours: number
  comments: string
  spentOn: string
  readonly createdOn: string
  updatedOn: string
}

export interface FakeWikiPage {
  readonly title: string
  readonly projectId: number
  text: string
  version: number
  readonly authorId: number
  comments: string
  parentTitle: string | null
  readonly createdOn: string
  updatedOn: string
  readonly attachments: FakeAttachment[]
}

export interface FakeVersion {
  readonly id: number
  readonly projectId: number
  name: string
  description: string
  status: string
  dueDate: string | null
  sharing: string
  readonly createdOn: string
  updatedOn: string
}

export interface FakeCategory {
  readonly id: number
  readonly projectId: number
  name: string
  assignedToId: number | null
}

export interface FakeMembership {
  readonly id: number
  readonly projectId: number
  readonly principalKind: "user" | "group"
  readonly principalId: number
  readonly roleIds: readonly number[]
}

export interface FakeRole {
  readonly id: number
  readonly name: string
}

export interface FakeTracker {
  readonly id: number
  readonly name: string
}

export interface FakeStatus {
  readonly id: number
  readonly name: string
  readonly isClosed: boolean
}

export interface FakeEnumeration {
  readonly id: number
  readonly name: string
  readonly isDefault: boolean
  readonly active: boolean
}

export interface SeenRequest {
  readonly method: string
  readonly path: string
  readonly apiPath: string
  readonly query: Readonly<Record<string, string>>
  readonly headers: Readonly<Record<string, string | string[] | undefined>>
  readonly body: Buffer
}

export interface FakeUpload {
  readonly id: number
  readonly token: string
  readonly filename: string
  readonly contentType: string
  readonly data: Uint8Array
  readonly authorId: number
  used: boolean
}

export interface Injected {
  readonly status: number
  readonly errors?: readonly string[]
  readonly headers?: Readonly<Record<string, string>>
  readonly body?: string
  readonly contentType?: string
  readonly location?: string
}

export interface FakeRedmineOptions {
  readonly base?: string
  readonly answerOrigin?: string
}

export const BOT_KEY = "0123456789abcdef0123456789abcdef01234567"
export const ANN_KEY = "fedcba9876543210fedcba9876543210fedcba98"

export const BOT: FakeUser = {
  id: 3,
  login: "bot",
  firstname: "Bot",
  lastname: "User",
  mail: "bot@example.com",
  hideMail: false,
  admin: false,
  apiKey: BOT_KEY,
}

export const ANN: FakeUser = {
  id: 4,
  login: "ann",
  firstname: "Ann",
  lastname: "Example",
  mail: "ann@example.com",
  hideMail: false,
  admin: false,
  apiKey: ANN_KEY,
}

const at = (day: number) => `2026-11-${String(day).padStart(2, "0")}T09:00:00Z`

const initialStatuses: readonly FakeStatus[] = [
  { id: 1, name: "New", isClosed: false },
  { id: 2, name: "In progress", isClosed: false },
  { id: 5, name: "Closed", isClosed: true },
]

const initialTrackers: readonly FakeTracker[] = [
  { id: 1, name: "Bug" },
  { id: 2, name: "Feature" },
]

const initialPriorities: readonly FakeEnumeration[] = [
  { id: 1, name: "Low", isDefault: false, active: true },
  { id: 2, name: "Normal", isDefault: true, active: true },
  { id: 3, name: "High", isDefault: false, active: true },
]

const initialActivities: readonly FakeEnumeration[] = [
  { id: 8, name: "Design", isDefault: false, active: true },
  { id: 9, name: "Development", isDefault: true, active: true },
]

const initialRoles: readonly FakeRole[] = [
  { id: 1, name: "Manager" },
  { id: 2, name: "Developer" },
  { id: 3, name: "Reporter" },
]

export function createFakeRedmine(options: FakeRedmineOptions = {}) {
  const base = options.base ?? ""
  const answerOrigin = options.answerOrigin ?? "https://wrong.example.com"
  let clock = Date.parse("2026-11-01T00:00:00Z")
  const now = () => {
    clock += 1000
    return new Date(clock).toISOString()
  }
  const users = new Map<number, FakeUser>([
    [BOT.id, BOT],
    [ANN.id, ANN],
  ])
  const projects = new Map<number, FakeProject>()
  const issues = new Map<number, FakeIssue>()
  const timeEntries = new Map<number, FakeTimeEntry>()
  const wikiPages = new Map<string, FakeWikiPage>()
  const versions = new Map<number, FakeVersion>()
  const categories = new Map<number, FakeCategory>()
  const memberships: FakeMembership[] = []
  const trackers = new Map<number, FakeTracker>(initialTrackers.map((entry) => [entry.id, entry]))
  const statuses = new Map<number, FakeStatus>(initialStatuses.map((entry) => [entry.id, entry]))
  const priorities = new Map<number, FakeEnumeration>(
    initialPriorities.map((entry) => [entry.id, entry]),
  )
  const activities = new Map<number, FakeEnumeration>(
    initialActivities.map((entry) => [entry.id, entry]),
  )
  const roles = new Map<number, FakeRole>(initialRoles.map((entry) => [entry.id, entry]))
  const state = { apiEnabled: true, maxAttachmentBytes: 5_242_880, watchersVisible: true }
  const seen: SeenRequest[] = []
  const failures = new Map<string, Injected>()
  const extraAttachments = new Map<number, FakeAttachment>()
  const uploads = new Map<string, FakeUpload>()
  let origin = ""
  let serial = 100

  const nextId = () => {
    serial += 1
    return serial
  }

  const userOf = (id: number): FakeUser => {
    const user = users.get(id)
    if (user === undefined) throw new Error(`no fake user ${id}`)
    return user
  }

  const projectOf = (wanted: string | null): FakeProject => {
    const found = [...projects.values()].find(
      (project) => String(project.id) === wanted || project.identifier === wanted,
    )
    if (found === undefined) throw new Refusal(404)
    return found
  }

  const issueOf = (id: number): FakeIssue => {
    const issue = issues.get(id)
    if (issue === undefined) throw new Refusal(404)
    return issue
  }

  const membershipOf = (user: number, project: FakeProject) =>
    memberships.some(
      (entry) =>
        entry.projectId === project.id &&
        entry.principalKind === "user" &&
        entry.principalId === user,
    )

  const readsProject = (user: number, project: FakeProject) =>
    project.isPublic || membershipOf(user, project)

  const readsIssue = (user: number, issue: FakeIssue) => {
    const project = projectOf(String(issue.projectId))
    if (!readsProject(user, project)) return false
    return !issue.isPrivate || issue.authorId === user || issue.assignedToId === user
  }

  const timeEntriesOfIssue = (id: number) =>
    [...timeEntries.values()].filter((entry) => entry.issueId === id)

  const spentHoursOf = (issue: FakeIssue) =>
    timeEntriesOfIssue(issue.id).reduce((sum, entry) => sum + entry.hours, 0)

  const descendantsOf = (issue: FakeIssue): readonly FakeIssue[] =>
    [...issues.values()]
      .filter((entry) => entry.parentId === issue.id)
      .flatMap((entry) => [entry, ...descendantsOf(entry)])

  const totalSpentHoursOf = (issue: FakeIssue) =>
    [issue, ...descendantsOf(issue)].reduce((sum, entry) => sum + spentHoursOf(entry), 0)

  const attachmentOf = (id: number): FakeAttachment => {
    for (const issue of issues.values()) {
      const found = issue.attachments.find((entry) => entry.id === id)
      if (found !== undefined) return found
    }
    for (const page of wikiPages.values()) {
      const found = page.attachments.find((entry) => entry.id === id)
      if (found !== undefined) return found
    }
    const found = extraAttachments.get(id)
    if (found === undefined) throw new Refusal(404)
    return found
  }

  const dataOfAttachment = (attachment: FakeAttachment) =>
    attachment.data ?? new Uint8Array(attachment.filesize)

  const presentEnumeration = (entry: FakeEnumeration) => ({
    id: entry.id,
    name: entry.name,
    is_default: entry.isDefault,
    active: entry.active,
  })

  const presentUser = (user: FakeUser, withKey = false) => ({
    id: user.id,
    login: user.login,
    admin: user.admin,
    firstname: user.firstname,
    lastname: user.lastname,
    ...(user.hideMail ? {} : { mail: user.mail }),
    created_on: at(1),
    updated_on: at(1),
    ...(withKey ? { api_key: user.apiKey } : {}),
  })

  const presentIdName = (id: number | null, name: string | undefined) =>
    id === null || name === undefined ? undefined : { id, name }

  const presentIssue = (issue: FakeIssue, includes: readonly string[]) => {
    const status = statuses.get(issue.statusId)
    const assigned = issue.assignedToId === null ? undefined : userOf(issue.assignedToId)
    return {
      id: issue.id,
      project: projectOf(String(issue.projectId)),
      tracker: trackers.get(issue.trackerId),
      status:
        status === undefined
          ? undefined
          : { id: status.id, name: status.name, is_closed: status.isClosed },
      priority: priorities.get(issue.priorityId),
      author: {
        id: issue.authorId,
        name: `${userOf(issue.authorId).firstname} ${userOf(issue.authorId).lastname}`,
      },
      assigned_to:
        assigned === undefined
          ? undefined
          : { id: assigned.id, name: `${assigned.firstname} ${assigned.lastname}` },
      category: presentIdName(issue.categoryId, categories.get(issue.categoryId ?? -1)?.name),
      fixed_version: presentIdName(
        issue.fixedVersionId,
        versions.get(issue.fixedVersionId ?? -1)?.name,
      ),
      ...(issue.parentId === null ? {} : { parent: { id: issue.parentId } }),
      subject: issue.subject,
      description: issue.description,
      done_ratio: issue.doneRatio,
      is_private: issue.isPrivate,
      estimated_hours: issue.estimatedHours,
      spent_hours: spentHoursOf(issue),
      total_spent_hours: totalSpentHoursOf(issue),
      created_on: issue.createdOn,
      updated_on: issue.updatedOn,
      ...(includes.includes("journals")
        ? {
            journals: issue.journals.map((journal) => ({
              id: journal.id,
              user: {
                id: journal.userId,
                name: `${userOf(journal.userId).firstname} ${userOf(journal.userId).lastname}`,
              },
              notes: journal.notes,
              created_on: journal.createdOn,
              updated_on: journal.updatedOn,
              private_notes: journal.privateNotes,
            })),
          }
        : {}),
      ...(includes.includes("attachments")
        ? { attachments: issue.attachments.map(presentAttachment) }
        : {}),
      ...(includes.includes("children")
        ? {
            children: [...issues.values()]
              .filter((child) => child.parentId === issue.id && readsIssue(issue.authorId, child))
              .map((child) => ({
                id: child.id,
                tracker: trackers.get(child.trackerId),
                subject: child.subject,
              })),
          }
        : {}),
      ...(includes.includes("relations") ? { relations: [] } : {}),
      ...(includes.includes("watchers") && state.watchersVisible
        ? {
            watchers: issue.watchers.map((watcherId) => ({
              id: watcherId,
              name: `${userOf(watcherId).firstname} ${userOf(watcherId).lastname}`,
            })),
          }
        : {}),
      ...(includes.includes("allowed_statuses")
        ? {
            allowed_statuses: [...statuses.values()].map((status) => ({
              id: status.id,
              name: status.name,
              is_closed: status.isClosed,
            })),
          }
        : {}),
    }
  }

  const presentAttachment = (attachment: FakeAttachment) => ({
    id: attachment.id,
    filename: attachment.filename,
    filesize: attachment.filesize,
    content_type: attachment.contentType === "" ? null : attachment.contentType,
    description: attachment.description,
    content_url: `${answerOrigin}/attachments/download/${attachment.id}/${encodeURIComponent(attachment.filename)}`,
    author: {
      id: attachment.authorId,
      name: `${userOf(attachment.authorId).firstname} ${userOf(attachment.authorId).lastname}`,
    },
    created_on: attachment.createdOn,
  })

  const presentMembership = (membership: FakeMembership) => {
    const principal =
      membership.principalKind === "user"
        ? users.get(membership.principalId)
        : ({ id: membership.principalId, name: "Team" } as const)
    return {
      id: membership.id,
      project: projectOf(String(membership.projectId)),
      [membership.principalKind]: {
        id: membership.principalId,
        name:
          principal === undefined
            ? undefined
            : "login" in principal
              ? `${principal.firstname} ${principal.lastname}`
              : principal.name,
      },
      roles: membership.roleIds.flatMap((id) => {
        const role = roles.get(id)
        return role === undefined ? [] : [{ id: role.id, name: role.name }]
      }),
    }
  }

  const presentTimeEntry = (entry: FakeTimeEntry) => {
    const issue = entry.issueId === null ? undefined : issues.get(entry.issueId)
    const activity = activities.get(entry.activityId)
    const user = userOf(entry.userId)
    return {
      id: entry.id,
      project: projectOf(String(entry.projectId)),
      ...(issue === undefined ? {} : { issue: { id: issue.id } }),
      user: { id: user.id, name: `${user.firstname} ${user.lastname}` },
      ...(activity === undefined ? {} : { activity: { id: activity.id, name: activity.name } }),
      hours: entry.hours,
      comments: entry.comments,
      spent_on: entry.spentOn,
      created_on: entry.createdOn,
      updated_on: entry.updatedOn,
    }
  }

  const presentWikiPage = (page: FakeWikiPage, withAttachments: boolean) => ({
    title: page.title,
    ...(page.parentTitle === null ? {} : { parent: { title: page.parentTitle } }),
    text: page.text,
    version: page.version,
    author: {
      id: page.authorId,
      name: `${userOf(page.authorId).firstname} ${userOf(page.authorId).lastname}`,
    },
    comments: page.comments,
    project: projectOf(String(page.projectId)),
    created_on: page.createdOn,
    updated_on: page.updatedOn,
    ...(withAttachments ? { attachments: page.attachments.map(presentAttachment) } : {}),
  })

  const presentProject = (project: FakeProject, includes: readonly string[]) => ({
    id: project.id,
    name: project.name,
    identifier: project.identifier,
    description: project.description,
    status: project.status,
    is_public: project.isPublic,
    ...(project.parentId === null
      ? {}
      : { parent: { id: project.parentId, name: projectOf(String(project.parentId)).name } }),
    created_on: at(1),
    updated_on: at(1),
    ...(includes.includes("trackers")
      ? { trackers: project.trackerIds.flatMap((id) => trackers.get(id) ?? []) }
      : {}),
    ...(includes.includes("issue_categories")
      ? {
          issue_categories: [...categories.values()].filter(
            (category) => category.projectId === project.id,
          ),
        }
      : {}),
    ...(includes.includes("enabled_modules")
      ? { enabled_modules: project.enabledModules.map((name) => ({ name })) }
      : {}),
    ...(includes.includes("time_entry_activities")
      ? { time_entry_activities: [...activities.values()].map(presentEnumeration) }
      : {}),
    ...(includes.includes("issue_custom_fields")
      ? { issue_custom_fields: project.issueCustomFields }
      : {}),
  })

  const intOf = (query: URLSearchParams, name: string): number | undefined => {
    const value = query.get(name)
    if (value === null || value === "") return undefined
    if (!/^\d+$/.test(value)) throw new Refusal(422, [`${name} is not a number`])
    return Number(value)
  }

  const pageOf = <T>(items: readonly T[], query: URLSearchParams) => {
    const limit = intOf(query, "limit") ?? 25
    const offset = intOf(query, "offset") ?? 0
    if (limit < 1 || limit > 100) throw new Refusal(422, ["Limit must be from 1 to 100"])
    return {
      items: items.slice(offset, offset + limit),
      meta: { total_count: items.length, offset, limit },
    }
  }

  const sorted = <T>(
    items: readonly T[],
    query: URLSearchParams,
    fields: Record<string, (item: T) => string | number>,
  ) => {
    const sort = query.get("sort")
    if (sort === null) return [...items]
    const ordered = [...items]
    for (const part of sort.split(",")) {
      const [name = "", direction = "asc"] = part.split(":")
      const key = fields[name]
      if (key === undefined) continue
      ordered.sort((left, right) => {
        const a = key(left)
        const b = key(right)
        const result = a < b ? -1 : a > b ? 1 : 0
        return direction === "desc" ? -result : result
      })
    }
    return ordered
  }

  const visibleIssues = (user: number) =>
    [...issues.values()].filter((issue) => readsIssue(user, issue))

  const filteredIssues = (user: number, query: URLSearchParams) => {
    let found = visibleIssues(user)
    const projectId = query.get("project_id")
    if (projectId !== null) {
      const project = projectOf(projectId)
      found = found.filter((issue) => issue.projectId === project.id)
    }
    const trackerId = intOf(query, "tracker_id")
    if (trackerId !== undefined) found = found.filter((issue) => issue.trackerId === trackerId)
    const statusId = query.get("status_id")
    if (statusId !== null && statusId !== "*") {
      if (statusId === "open")
        found = found.filter((issue) => !statuses.get(issue.statusId)?.isClosed)
      else if (statusId === "closed")
        found = found.filter((issue) => statuses.get(issue.statusId)?.isClosed)
      else {
        const wanted = Number(statusId)
        found = found.filter((issue) => issue.statusId === wanted)
      }
    }
    const assigned = query.get("assigned_to_id")
    if (assigned !== null) {
      if (assigned === "me") found = found.filter((issue) => issue.assignedToId === user)
      else if (assigned === "!*") found = found.filter((issue) => issue.assignedToId === null)
      else {
        const wanted = Number(assigned)
        found = found.filter((issue) => issue.assignedToId === wanted)
      }
    }
    const author = query.get("author_id")
    if (author !== null) {
      if (author === "me") found = found.filter((issue) => issue.authorId === user)
      else {
        const wanted = Number(author)
        found = found.filter((issue) => issue.authorId === wanted)
      }
    }
    const version = intOf(query, "fixed_version_id")
    if (version !== undefined) found = found.filter((issue) => issue.fixedVersionId === version)
    const parent = query.get("parent_id")
    if (parent !== null) {
      if (parent === "!*") found = found.filter((issue) => issue.parentId === null)
      else {
        const wanted = Number(parent)
        found = found.filter((issue) => issue.parentId === wanted)
      }
    }
    const updated = query.get("updated_on")
    if (updated?.startsWith(">=")) {
      const from = updated.slice(2)
      found = found.filter((issue) => issue.updatedOn.slice(0, 10) >= from)
    }
    return sorted(found, query, {
      id: (issue) => issue.id,
      subject: (issue) => issue.subject,
      updated_on: (issue) => issue.updatedOn,
      created_on: (issue) => issue.createdOn,
    })
  }

  const search = (user: number, project: FakeProject | undefined, query: URLSearchParams) => {
    const words = (query.get("q") ?? "").toLowerCase()
    const titlesOnly = query.get("titles_only") === "1"
    const openIssues = query.get("open_issues") === "1"
    const kinds = ["issues", "wiki_pages", "projects"].filter((kind) => query.get(kind) === "1")
    const wanted = kinds.length === 0 ? ["issues", "wiki_pages", "projects"] : kinds
    const results: unknown[] = []
    if (wanted.includes("issues")) {
      const found = (
        project === undefined
          ? visibleIssues(user)
          : visibleIssues(user).filter((issue) => issue.projectId === project.id)
      )
        .filter((issue) => !openIssues || !statuses.get(issue.statusId)?.isClosed)
        .filter(
          (issue) =>
            issue.subject.toLowerCase().includes(words) ||
            (!titlesOnly && issue.description.toLowerCase().includes(words)),
        )
      for (const issue of found) {
        results.push({
          id: issue.id,
          title: issue.subject,
          type: "issue",
          url: `${answerOrigin}/issues/${issue.id}`,
          description: issue.description,
          datetime: issue.updatedOn,
        })
      }
    }
    if (wanted.includes("wiki_pages")) {
      for (const page of wikiPages.values()) {
        const pageProject = projectOf(String(page.projectId))
        if (project !== undefined && pageProject.id !== project.id) continue
        if (!readsProject(user, pageProject)) continue
        if (
          page.title.toLowerCase().includes(words) ||
          (!titlesOnly && page.text.toLowerCase().includes(words))
        ) {
          results.push({
            id: page.title,
            title: page.title,
            type: "wiki-page",
            url: `${answerOrigin}/projects/${pageProject.identifier}/wiki/${encodeURIComponent(page.title)}`,
            description: page.text,
            datetime: page.updatedOn,
          })
        }
      }
    }
    if (wanted.includes("projects") && project === undefined) {
      for (const entry of projects.values()) {
        if (!readsProject(user, entry)) continue
        if (
          entry.name.toLowerCase().includes(words) ||
          (!titlesOnly && entry.description.toLowerCase().includes(words))
        ) {
          results.push({
            id: entry.id,
            title: entry.name,
            type: "project",
            url: `${answerOrigin}/projects/${entry.identifier}`,
            description: entry.description,
            datetime: at(1),
          })
        }
      }
    }
    return results
  }

  const handleGet = (user: number, apiPath: string, query: URLSearchParams): unknown => {
    if (apiPath === "/users/current.json") return { user: presentUser(userOf(user), true) }
    if (apiPath === "/search.json") {
      const found = search(user, undefined, query)
      const page = pageOf(found, query)
      return { results: page.items, ...page.meta }
    }
    const attachmentPath = /^\/attachments\/(\d+)\.json$/.exec(apiPath)
    if (attachmentPath !== null) {
      return { attachment: presentAttachment(attachmentOf(Number(attachmentPath[1]))) }
    }
    const projectSearch = /^\/projects\/([^/]+)\/search\.json$/.exec(apiPath)
    if (projectSearch !== null) {
      const project = projectOf(decodeURIComponent(projectSearch[1] ?? ""))
      if (!readsProject(user, project)) throw new Refusal(403)
      const found = search(user, project, query)
      const page = pageOf(found, query)
      return { results: page.items, ...page.meta }
    }
    if (apiPath === "/issues.json") {
      const page = pageOf(filteredIssues(user, query), query)
      return { issues: page.items.map((issue) => presentIssue(issue, [])), ...page.meta }
    }
    const issuePath = /^\/issues\/(\d+)\.json$/.exec(apiPath)
    if (issuePath !== null) {
      const issue = issueOf(Number(issuePath[1]))
      if (!readsIssue(user, issue)) throw new Refusal(403)
      const includes = (query.get("include") ?? "").split(",").filter((name) => name !== "")
      return { issue: presentIssue(issue, includes) }
    }
    if (apiPath === "/projects.json") {
      const visible = [...projects.values()].filter((project) => readsProject(user, project))
      const page = pageOf(visible, query)
      return { projects: page.items.map((project) => presentProject(project, [])), ...page.meta }
    }
    const membershipsPath = /^\/projects\/([^/]+)\/memberships\.json$/.exec(apiPath)
    if (membershipsPath !== null) {
      const project = projectOf(decodeURIComponent(membershipsPath[1] ?? ""))
      if (!readsProject(user, project)) throw new Refusal(403)
      const found = memberships.filter((entry) => entry.projectId === project.id)
      const page = pageOf(found, query)
      return { memberships: page.items.map(presentMembership), ...page.meta }
    }
    const versionsPath = /^\/projects\/([^/]+)\/versions\.json$/.exec(apiPath)
    if (versionsPath !== null) {
      const project = projectOf(decodeURIComponent(versionsPath[1] ?? ""))
      if (!readsProject(user, project)) throw new Refusal(403)
      const found = [...versions.values()].filter((version) => version.projectId === project.id)
      return {
        versions: found.map((version) => ({
          id: version.id,
          project: projectOf(String(version.projectId)),
          name: version.name,
          description: version.description,
          status: version.status,
          due_date: version.dueDate,
          sharing: version.sharing,
          created_on: version.createdOn,
          updated_on: version.updatedOn,
        })),
        total_count: found.length,
      }
    }
    const categoriesPath = /^\/projects\/([^/]+)\/issue_categories\.json$/.exec(apiPath)
    if (categoriesPath !== null) {
      const project = projectOf(decodeURIComponent(categoriesPath[1] ?? ""))
      if (!readsProject(user, project)) throw new Refusal(403)
      const found = [...categories.values()].filter((category) => category.projectId === project.id)
      return {
        issue_categories: found.map((category) => ({
          id: category.id,
          project: projectOf(String(category.projectId)),
          name: category.name,
          ...(category.assignedToId === null
            ? {}
            : {
                assigned_to: {
                  id: category.assignedToId,
                  name: `${userOf(category.assignedToId).firstname} ${userOf(category.assignedToId).lastname}`,
                },
              }),
        })),
        total_count: found.length,
      }
    }
    const wikiIndex = /^\/projects\/([^/]+)\/wiki\/index\.json$/.exec(apiPath)
    if (wikiIndex !== null) {
      const project = projectOf(decodeURIComponent(wikiIndex[1] ?? ""))
      if (!readsProject(user, project)) throw new Refusal(403)
      return {
        wiki_pages: [...wikiPages.values()]
          .filter((page) => page.projectId === project.id)
          .map((page) => ({
            title: page.title,
            ...(page.parentTitle === null ? {} : { parent: { title: page.parentTitle } }),
            version: page.version,
            project: projectOf(String(page.projectId)),
            created_on: page.createdOn,
            updated_on: page.updatedOn,
          })),
      }
    }
    const wikiPage = /^\/projects\/([^/]+)\/wiki\/(.+)\.json$/.exec(apiPath)
    if (wikiPage !== null) {
      const project = projectOf(decodeURIComponent(wikiPage[1] ?? ""))
      if (!readsProject(user, project)) throw new Refusal(403)
      const title = decodeURIComponent(wikiPage[2] ?? "")
      const page = wikiPages.get(`${project.id}:${title}`)
      if (page === undefined) throw new Refusal(404)
      const includes = (query.get("include") ?? "").split(",")
      return { wiki_page: presentWikiPage(page, includes.includes("attachments")) }
    }
    const projectPath = /^\/projects\/([^/]+)\.json$/.exec(apiPath)
    if (projectPath !== null) {
      const project = projectOf(decodeURIComponent(projectPath[1] ?? ""))
      if (!readsProject(user, project)) throw new Refusal(403)
      const includes = (query.get("include") ?? "").split(",").filter((name) => name !== "")
      return { project: presentProject(project, includes) }
    }
    if (apiPath === "/trackers.json") return { trackers: [...trackers.values()] }
    if (apiPath === "/issue_statuses.json") {
      return {
        issue_statuses: [...statuses.values()].map((status) => ({
          id: status.id,
          name: status.name,
          is_closed: status.isClosed,
        })),
      }
    }
    if (apiPath === "/enumerations/issue_priorities.json") {
      return { issue_priorities: [...priorities.values()].map(presentEnumeration) }
    }
    if (apiPath === "/enumerations/time_entry_activities.json") {
      return { time_entry_activities: [...activities.values()].map(presentEnumeration) }
    }
    const timeEntryPath = /^\/time_entries\/(\d+)\.json$/.exec(apiPath)
    if (timeEntryPath !== null) {
      const entry = timeEntries.get(Number(timeEntryPath[1]))
      if (entry === undefined) throw new Refusal(404)
      return { time_entry: presentTimeEntry(entry) }
    }
    if (apiPath === "/time_entries.json") {
      let found = [...timeEntries.values()]
      const userId = query.get("user_id")
      if (userId !== null) {
        if (userId === "me") found = found.filter((entry) => entry.userId === user)
        else {
          const wanted = Number(userId)
          found = found.filter((entry) => entry.userId === wanted)
        }
      }
      const projectId = query.get("project_id")
      if (projectId !== null) {
        const project = projectOf(projectId)
        found = found.filter((entry) => entry.projectId === project.id)
      }
      const issueId = intOf(query, "issue_id")
      if (issueId !== undefined) found = found.filter((entry) => entry.issueId === issueId)
      const from = query.get("from")
      if (from !== null) found = found.filter((entry) => entry.spentOn >= from)
      const to = query.get("to")
      if (to !== null) found = found.filter((entry) => entry.spentOn <= to)
      found = sorted(found, query, {
        id: (entry) => entry.id,
        spent_on: (entry) => entry.spentOn,
        updated_on: (entry) => entry.updatedOn,
      })
      const page = pageOf(found, query)
      return { time_entries: page.items.map(presentTimeEntry), ...page.meta }
    }
    throw new Refusal(404)
  }

  const jsonBodyOf = (body: Buffer): Record<string, unknown> => {
    if (body.length === 0) return {}
    const parsed: unknown = JSON.parse(body.toString("utf8"))
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      throw new Refusal(422, ["The body is not an object"])
    }
    return parsed as Record<string, unknown>
  }

  const numberField = (value: unknown, name: string): number => {
    const parsed = typeof value === "string" ? Number(value) : value
    if (typeof parsed !== "number" || !Number.isFinite(parsed)) {
      throw new Refusal(422, [`${name} is not a number`])
    }
    return parsed
  }

  const idListOf = (value: unknown, name: string): number[] => {
    if (!Array.isArray(value)) throw new Refusal(422, [`${name} is not a list`])
    return value.map((entry: unknown) => numberField(entry, name))
  }

  const customFieldsOf = (value: unknown): readonly { id: number; value: string }[] => {
    if (!Array.isArray(value)) throw new Refusal(422, ["custom_fields is not a list"])
    return value.map((entry: unknown) => {
      if (typeof entry !== "object" || entry === null) {
        throw new Refusal(422, ["a custom field is not an object"])
      }
      const field = entry as Record<string, unknown>
      return {
        id: numberField(field.id, "custom_fields"),
        value: typeof field.value === "string" ? field.value : String(field.value ?? ""),
      }
    })
  }

  const attachmentsFromUploads = (value: unknown, user: number): readonly FakeAttachment[] => {
    if (value === undefined) return []
    if (!Array.isArray(value)) throw new Refusal(422, ["uploads is not a list"])
    return value.map((item: unknown) => {
      if (typeof item !== "object" || item === null) {
        throw new Refusal(422, ["an upload is not an object"])
      }
      const entry = item as Record<string, unknown>
      const token = entry.token
      if (typeof token !== "string") throw new Refusal(422, ["an upload has no token"])
      const upload = uploads.get(token)
      if (upload === undefined || upload.authorId !== user) {
        throw new Refusal(422, ["Attachment token is invalid"])
      }
      upload.used = true
      const description = typeof entry.description === "string" ? entry.description : ""
      return {
        id: nextId(),
        filename: upload.filename,
        filesize: upload.data.byteLength,
        contentType: upload.contentType,
        description,
        authorId: user,
        createdOn: now(),
        data: upload.data,
      }
    })
  }

  const applyIssueFields = (
    issue: FakeIssue,
    fields: Record<string, unknown>,
    user: number,
  ): readonly FakeAttachment[] => {
    if (fields.project_id !== undefined) {
      const project = projectOf(String(fields.project_id))
      ;(issue as { projectId: number }).projectId = project.id
    }
    for (const [name, property] of [
      ["tracker_id", "trackerId"],
      ["status_id", "statusId"],
      ["priority_id", "priorityId"],
      ["assigned_to_id", "assignedToId"],
      ["category_id", "categoryId"],
      ["fixed_version_id", "fixedVersionId"],
      ["parent_id", "parentId"],
      ["parent_issue_id", "parentId"],
    ] as const) {
      if (fields[name] !== undefined) {
        const value = fields[name]
        ;(issue as unknown as Record<string, unknown>)[property] =
          value === null || value === "" ? null : numberField(value, name)
      }
    }
    for (const [name, property] of [
      ["subject", "subject"],
      ["description", "description"],
    ] as const) {
      if (fields[name] !== undefined) {
        ;(issue as unknown as Record<string, unknown>)[property] = String(fields[name])
      }
    }
    if (fields.is_private !== undefined) issue.isPrivate = Boolean(fields.is_private)
    if (fields.done_ratio !== undefined)
      issue.doneRatio = numberField(fields.done_ratio, "done_ratio")
    if (fields.estimated_hours !== undefined) {
      issue.estimatedHours = numberField(fields.estimated_hours, "estimated_hours")
    }
    if (fields.watcher_user_ids !== undefined) {
      const wanted = idListOf(fields.watcher_user_ids, "watcher_user_ids")
      issue.watchers = [issue.authorId, ...wanted.filter((id) => id !== issue.authorId)]
    }
    if (fields.custom_fields !== undefined) {
      issue.customFields = customFieldsOf(fields.custom_fields)
    }
    return attachmentsFromUploads(fields.uploads, user)
  }

  const writeIssue = (user: number, method: string, id: number | undefined, body: Buffer) => {
    const payload = jsonBodyOf(body)
    if (method === "POST") {
      const fields = payload.issue
      if (typeof fields !== "object" || fields === null) {
        throw new Refusal(422, ["issue is missing"])
      }
      const issueFields = fields as Record<string, unknown>
      const project = projectOf(String(issueFields.project_id ?? ""))
      const subject = issueFields.subject
      if (typeof subject !== "string" || subject.trim() === "") {
        throw new Refusal(422, ["Subject cannot be blank"])
      }
      const created = now()
      const issue: FakeIssue = {
        id: nextId(),
        projectId: project.id,
        trackerId: 1,
        statusId: 1,
        priorityId: 2,
        authorId: user,
        assignedToId: null,
        categoryId: null,
        fixedVersionId: null,
        parentId: null,
        subject,
        description: "",
        isPrivate: false,
        doneRatio: 0,
        estimatedHours: null,
        watchers: [user],
        customFields: [],
        createdOn: created,
        updatedOn: created,
        journals: [],
        attachments: [],
      }
      const attachments = applyIssueFields(issue, issueFields, user)
      issue.attachments.push(...attachments)
      issues.set(issue.id, issue)
      return { status: 201, value: { issue: presentIssue(issue, []) } }
    }
    const issue = issueOf(id ?? 0)
    if (method === "PUT") {
      const fields = payload.issue
      if (typeof fields !== "object" || fields === null) {
        throw new Refusal(422, ["issue is missing"])
      }
      const issueFields = fields as Record<string, unknown>
      const attachments = applyIssueFields(issue, issueFields, user)
      issue.attachments.push(...attachments)
      const notes = issueFields.notes
      if (typeof notes === "string" && notes.trim() !== "") {
        issue.journals.push({
          id: nextId(),
          userId: user,
          notes,
          createdOn: now(),
          updatedOn: now(),
          privateNotes: issueFields.private_notes === true,
        })
      }
      issue.updatedOn = now()
      return { status: 204 }
    }
    for (const child of descendantsOf(issue)) {
      issues.delete(child.id)
      for (const entry of timeEntriesOfIssue(child.id)) timeEntries.delete(entry.id)
    }
    for (const entry of timeEntriesOfIssue(issue.id)) timeEntries.delete(entry.id)
    issues.delete(issue.id)
    return { status: 204 }
  }

  const writeTimeEntry = (user: number, method: string, id: number | undefined, body: Buffer) => {
    const payload = jsonBodyOf(body)
    if (method === "POST") {
      const fields = payload.time_entry
      if (typeof fields !== "object" || fields === null) {
        throw new Refusal(422, ["time_entry is missing"])
      }
      const entryFields = fields as Record<string, unknown>
      const issueId =
        entryFields.issue_id === undefined ? null : numberField(entryFields.issue_id, "issue_id")
      const issue = issueId === null ? undefined : issueOf(issueId)
      const project =
        issue === undefined
          ? projectOf(String(entryFields.project_id ?? ""))
          : projectOf(String(issue.projectId))
      if (entryFields.hours === undefined) throw new Refusal(422, ["Hours cannot be blank"])
      if (entryFields.spent_on === undefined) throw new Refusal(422, ["Spent on cannot be blank"])
      const created = now()
      const entry: FakeTimeEntry = {
        id: nextId(),
        projectId: project.id,
        issueId: issue?.id ?? null,
        userId: user,
        activityId:
          entryFields.activity_id === undefined
            ? 9
            : numberField(entryFields.activity_id, "activity_id"),
        hours: numberField(entryFields.hours, "hours"),
        comments: typeof entryFields.comments === "string" ? entryFields.comments : "",
        spentOn: String(entryFields.spent_on),
        createdOn: created,
        updatedOn: created,
      }
      timeEntries.set(entry.id, entry)
      return { status: 201, value: { time_entry: presentTimeEntry(entry) } }
    }
    const entry = timeEntries.get(id ?? 0)
    if (entry === undefined) throw new Refusal(404)
    if (method === "PUT") {
      const fields = payload.time_entry
      if (typeof fields !== "object" || fields === null) {
        throw new Refusal(422, ["time_entry is missing"])
      }
      const entryFields = fields as Record<string, unknown>
      if (entryFields.hours !== undefined) entry.hours = numberField(entryFields.hours, "hours")
      if (entryFields.spent_on !== undefined) entry.spentOn = String(entryFields.spent_on)
      if (entryFields.comments !== undefined) entry.comments = String(entryFields.comments)
      if (entryFields.activity_id !== undefined) {
        ;(entry as { activityId: number }).activityId = numberField(
          entryFields.activity_id,
          "activity_id",
        )
      }
      if (entryFields.issue_id !== undefined) {
        const issue = issueOf(numberField(entryFields.issue_id, "issue_id"))
        ;(entry as { issueId: number | null }).issueId = issue.id
        ;(entry as { projectId: number }).projectId = issue.projectId
      }
      entry.updatedOn = now()
      return { status: 204 }
    }
    timeEntries.delete(entry.id)
    return { status: 204 }
  }

  const writeWiki = (
    user: number,
    method: string,
    projectId: number,
    title: string,
    body: Buffer,
  ) => {
    const key = `${projectId}:${title}`
    const page = wikiPages.get(key)
    if (method === "DELETE") {
      if (page === undefined) throw new Refusal(404)
      for (const child of wikiPages.values()) {
        if (child.projectId === projectId && child.parentTitle === title) {
          ;(child as { parentTitle: string | null }).parentTitle = null
        }
      }
      wikiPages.delete(key)
      return { status: 204 }
    }
    const payload = jsonBodyOf(body)
    const fields = payload.wiki_page
    if (typeof fields !== "object" || fields === null) {
      throw new Refusal(422, ["wiki_page is missing"])
    }
    const pageFields = fields as Record<string, unknown>
    if (page === undefined) {
      const created = now()
      const made: FakeWikiPage = {
        title,
        projectId,
        text: typeof pageFields.text === "string" ? pageFields.text : "",
        version: 1,
        authorId: user,
        comments: typeof pageFields.comments === "string" ? pageFields.comments : "",
        parentTitle: typeof pageFields.parent_title === "string" ? pageFields.parent_title : null,
        createdOn: created,
        updatedOn: created,
        attachments: [],
      }
      made.attachments.push(...attachmentsFromUploads(pageFields.uploads, user))
      wikiPages.set(key, made)
      return { status: 201, value: { wiki_page: presentWikiPage(made, false) } }
    }
    if (
      pageFields.version !== undefined &&
      numberField(pageFields.version, "version") !== page.version
    ) {
      throw new Refusal(409)
    }
    if (typeof pageFields.text === "string") page.text = pageFields.text
    if (typeof pageFields.comments === "string") page.comments = pageFields.comments
    if (typeof pageFields.parent_title === "string") page.parentTitle = pageFields.parent_title
    if (pageFields.parent_title === null) page.parentTitle = null
    page.version += 1
    page.updatedOn = now()
    page.attachments.push(...attachmentsFromUploads(pageFields.uploads, user))
    return { status: 204 }
  }

  const writeUpload = (
    user: number,
    query: URLSearchParams,
    body: Buffer,
    contentType: string | undefined,
  ) => {
    if (contentType === undefined || !contentType.startsWith("application/octet-stream")) {
      throw new Refusal(406)
    }
    if (body.byteLength > state.maxAttachmentBytes) {
      throw new Refusal(422, ["File is too large"])
    }
    const token = `token-${nextId().toString(16)}`
    const id = nextId()
    uploads.set(token, {
      id,
      token,
      filename: query.get("filename") ?? "file",
      contentType: query.get("content_type") ?? "application/octet-stream",
      data: body,
      authorId: user,
      used: false,
    })
    return { status: 201, value: { upload: { id, token } } }
  }

  const handleWrite = (
    user: number,
    method: string,
    apiPath: string,
    query: URLSearchParams,
    body: Buffer,
    contentType: string | undefined,
  ): { status: number; value?: unknown } => {
    if (apiPath === "/uploads.json") return writeUpload(user, query, body, contentType)
    if (apiPath === "/issues.json") return writeIssue(user, method, undefined, body)
    const watchersPath = /^\/issues\/(\d+)\/watchers\.json$/.exec(apiPath)
    if (watchersPath !== null && method === "POST") {
      const issue = issueOf(Number(watchersPath[1]))
      if (!readsIssue(user, issue)) throw new Refusal(403)
      const payload = jsonBodyOf(body)
      const watcher = numberField(payload.user_id, "user_id")
      if (!issue.watchers.includes(watcher)) issue.watchers.push(watcher)
      return { status: 204 }
    }
    const watcherPath = /^\/issues\/(\d+)\/watchers\/(\d+)\.json$/.exec(apiPath)
    if (watcherPath !== null && method === "DELETE") {
      const issue = issueOf(Number(watcherPath[1]))
      if (!readsIssue(user, issue)) throw new Refusal(403)
      issue.watchers = issue.watchers.filter((id) => id !== Number(watcherPath[2]))
      return { status: 204 }
    }
    const issuePath = /^\/issues\/(\d+)\.json$/.exec(apiPath)
    if (issuePath !== null) return writeIssue(user, method, Number(issuePath[1]), body)
    if (apiPath === "/time_entries.json") return writeTimeEntry(user, method, undefined, body)
    const timePath = /^\/time_entries\/(\d+)\.json$/.exec(apiPath)
    if (timePath !== null) return writeTimeEntry(user, method, Number(timePath[1]), body)
    const wikiPath = /^\/projects\/([^/]+)\/wiki\/(.+)\.json$/.exec(apiPath)
    if (wikiPath !== null) {
      const project = projectOf(decodeURIComponent(wikiPath[1] ?? ""))
      if (!readsProject(user, project)) throw new Refusal(403)
      return writeWiki(user, method, project.id, decodeURIComponent(wikiPath[2] ?? ""), body)
    }
    throw new Refusal(404)
  }

  class Refusal extends Error {
    constructor(
      readonly status: number,
      readonly errors?: readonly string[],
    ) {
      super(`fake Redmine refused with ${status}`)
    }
  }

  const sendJson = (
    response: ServerResponse,
    status: number,
    value: unknown,
    headers: Readonly<Record<string, string>> = {},
  ) => {
    response.writeHead(status, { "content-type": "application/json", ...headers })
    response.end(JSON.stringify(value))
  }

  const sendError = (response: ServerResponse, status: number, errors: readonly string[]) => {
    sendJson(response, status, { errors })
  }

  const sendInjected = (response: ServerResponse, injected: Injected) => {
    if (injected.location !== undefined) {
      response.writeHead(injected.status, { ...injected.headers, location: injected.location })
      response.end()
      return
    }
    if (injected.body !== undefined) {
      response.writeHead(injected.status, {
        "content-type": injected.contentType ?? "text/plain",
        ...injected.headers,
      })
      response.end(injected.body)
      return
    }
    sendJson(response, injected.status, { errors: injected.errors ?? [] }, injected.headers ?? {})
  }

  const keyOf = (request: IncomingMessage): string | undefined => {
    const value = request.headers["x-redmine-api-key"]
    return typeof value === "string" ? value : undefined
  }

  const userOfKey = (key: string | undefined) =>
    key === undefined ? undefined : [...users.values()].find((user) => user.apiKey === key)

  const handle = async (request: IncomingMessage, response: ServerResponse, body: Buffer) => {
    const target = new URL(request.url ?? "/", "http://fake.test")
    const path = target.pathname
    if (path.startsWith(`${base}/moved/`)) {
      response.writeHead(301, {
        location: `https://redmine.example.com${path.slice(`${base}/moved`.length)}`,
      })
      response.end()
      return
    }
    if (path.startsWith(`${base}/not-redmine/`)) {
      response.writeHead(200, { "content-type": "text/html" })
      response.end("<html><body>Not Redmine</body></html>")
      return
    }
    if (!path.startsWith(`${base}/`)) {
      sendError(response, 404, ["Not found"])
      return
    }
    const apiPath = path.slice(base.length)
    seen.push({
      method: request.method ?? "",
      path,
      apiPath,
      query: Object.fromEntries(target.searchParams),
      headers: request.headers,
      body,
    })
    if (!state.apiEnabled) {
      sendError(response, 403, ["REST API is disabled"])
      return
    }
    const user = userOfKey(keyOf(request))
    if (user === undefined) {
      response.writeHead(401, { "content-type": "text/plain" })
      response.end("HTTP Authorization required")
      return
    }
    const failure = failures.get(`${request.method ?? "GET"} ${apiPath}`) ?? failures.get(apiPath)
    if (failure !== undefined) {
      failures.delete(`${request.method ?? "GET"} ${apiPath}`)
      failures.delete(apiPath)
      sendInjected(response, failure)
      return
    }
    if (request.method === "GET") {
      const download = /^\/attachments\/download\/(\d+)$/.exec(apiPath)
      if (download !== null) {
        const attachment = attachmentOf(Number(download[1]))
        response.writeHead(200, {
          "content-type": attachment.contentType || "application/octet-stream",
        })
        response.end(Buffer.from(dataOfAttachment(attachment)))
        return
      }
      try {
        sendJson(response, 200, handleGet(user.id, apiPath, target.searchParams))
      } catch (error) {
        if (!(error instanceof Refusal)) throw error
        sendError(response, error.status, error.errors ?? [])
      }
      return
    }
    try {
      const result = handleWrite(
        user.id,
        request.method ?? "",
        apiPath,
        target.searchParams,
        body,
        request.headers["content-type"],
      )
      if (result.value === undefined) {
        response.writeHead(result.status)
        response.end()
        return
      }
      sendJson(response, result.status, result.value)
    } catch (error) {
      if (!(error instanceof Refusal)) throw error
      if (error.status === 406) {
        response.writeHead(406)
        response.end()
        return
      }
      sendError(response, error.status, error.errors ?? [])
    }
  }

  const server = createServer((request, response) => {
    const chunks: Buffer[] = []
    request.on("data", (chunk: Buffer) => chunks.push(chunk))
    request.on("end", () => {
      handle(request, response, Buffer.concat(chunks)).catch((error: unknown) => {
        response.writeHead(500, { "content-type": "text/plain" })
        response.end(String(error))
      })
    })
  })

  const addProject = (
    project: Partial<FakeProject> & { readonly name: string; readonly identifier: string },
  ) => {
    const created: FakeProject = {
      id: nextId(),
      description: "",
      status: 1,
      isPublic: true,
      parentId: null,
      trackerIds: [1, 2],
      enabledModules: ["issue_tracking", "wiki", "time_tracking"],
      issueCustomFields: [],
      ...project,
    }
    projects.set(created.id, created)
    return created
  }

  const addIssue = (
    issue: Partial<FakeIssue> & {
      readonly projectId: number
      readonly subject: string
      readonly authorId: number
    },
  ) => {
    const created = now()
    const added: FakeIssue = {
      id: nextId(),
      trackerId: 1,
      statusId: 1,
      priorityId: 2,
      assignedToId: null,
      categoryId: null,
      fixedVersionId: null,
      parentId: null,
      description: "",
      isPrivate: false,
      doneRatio: 0,
      estimatedHours: null,
      createdOn: created,
      updatedOn: created,
      journals: [],
      attachments: [],
      ...issue,
      watchers: issue.watchers ?? [issue.authorId],
      customFields: issue.customFields ?? [],
    }
    issues.set(added.id, added)
    return added
  }

  const addTimeEntry = (
    entry: Partial<FakeTimeEntry> & {
      readonly projectId: number
      readonly userId: number
      readonly hours: number
      readonly spentOn: string
    },
  ) => {
    const created = now()
    const added: FakeTimeEntry = {
      id: nextId(),
      issueId: null,
      activityId: 9,
      comments: "",
      createdOn: created,
      updatedOn: created,
      ...entry,
    }
    timeEntries.set(added.id, added)
    return added
  }

  const addWikiPage = (
    page: Partial<FakeWikiPage> & {
      readonly projectId: number
      readonly title: string
      readonly authorId: number
    },
  ) => {
    const created = now()
    const added: FakeWikiPage = {
      text: "",
      version: 1,
      comments: "",
      parentTitle: null,
      createdOn: created,
      updatedOn: created,
      attachments: [],
      ...page,
    }
    wikiPages.set(`${added.projectId}:${added.title}`, added)
    return added
  }

  const project = addProject({
    id: 1,
    identifier: "website",
    name: "Website",
    description: "The public web site.",
  })
  const secret = addProject({
    id: 2,
    identifier: "secret",
    name: "Secret plan",
    description: "Not for the bot.",
    isPublic: false,
  })
  for (const entry of [
    { projectId: 1, principalId: BOT.id, roleIds: [2] },
    { projectId: 1, principalId: ANN.id, roleIds: [1] },
    { projectId: 2, principalId: ANN.id, roleIds: [1] },
  ]) {
    memberships.push({ id: nextId(), principalKind: "user", ...entry })
  }
  versions.set(1, {
    id: 1,
    projectId: project.id,
    name: "1.0",
    description: "The first release.",
    status: "open",
    dueDate: "2027-01-31",
    sharing: "none",
    createdOn: at(1),
    updatedOn: at(1),
  })
  versions.set(2, {
    id: 2,
    projectId: secret.id,
    name: "Plan",
    description: "",
    status: "open",
    dueDate: null,
    sharing: "none",
    createdOn: at(1),
    updatedOn: at(1),
  })
  categories.set(1, { id: 1, projectId: project.id, name: "Backend", assignedToId: BOT.id })
  categories.set(2, { id: 2, projectId: secret.id, name: "Plan", assignedToId: null })

  const loginIssue = addIssue({
    id: 1,
    projectId: project.id,
    trackerId: 1,
    statusId: 2,
    priorityId: 3,
    authorId: ANN.id,
    assignedToId: BOT.id,
    categoryId: 1,
    fixedVersionId: 1,
    subject: "Fix the login page",
    description: "The login form fails when the password has a space.",
    updatedOn: at(20),
  })
  loginIssue.journals.push(
    {
      id: 1,
      userId: ANN.id,
      notes: "I can reproduce this with Chrome.",
      createdOn: at(10),
      updatedOn: at(10),
      privateNotes: false,
    },
    {
      id: 2,
      userId: BOT.id,
      notes: "The session cookie was not set.",
      createdOn: at(11),
      updatedOn: at(11),
      privateNotes: true,
    },
  )
  loginIssue.attachments.push({
    id: 10,
    filename: "screen.png",
    filesize: 1234,
    contentType: "image/png",
    description: "The error message",
    authorId: ANN.id,
    createdOn: at(10),
    data: new Uint8Array(1234).fill(65),
  })
  const guideIssue = addIssue({
    id: 2,
    projectId: project.id,
    trackerId: 2,
    statusId: 5,
    authorId: BOT.id,
    assignedToId: ANN.id,
    subject: "Write the setup guide",
    description: "A short guide for new people.",
    updatedOn: at(21),
  })
  addIssue({
    id: 3,
    projectId: secret.id,
    trackerId: 1,
    authorId: ANN.id,
    subject: "Plan the launch",
    description: "Nobody else may see this.",
    updatedOn: at(22),
  })
  addIssue({
    id: 4,
    projectId: project.id,
    trackerId: 1,
    parentId: loginIssue.id,
    authorId: BOT.id,
    assignedToId: BOT.id,
    subject: "Add a test for spaces",
    description: "A test for the password with a space.",
    updatedOn: at(23),
  })

  addTimeEntry({
    id: 1,
    projectId: project.id,
    issueId: loginIssue.id,
    userId: BOT.id,
    activityId: 9,
    hours: 1.5,
    comments: "Found the cookie bug.",
    spentOn: "2026-12-01",
  })
  addTimeEntry({
    id: 2,
    projectId: project.id,
    issueId: loginIssue.id,
    userId: ANN.id,
    activityId: 8,
    hours: 3,
    comments: "Reviewed the design.",
    spentOn: "2026-12-02",
  })
  addTimeEntry({
    id: 3,
    projectId: project.id,
    issueId: guideIssue.id,
    userId: BOT.id,
    activityId: 9,
    hours: 2,
    comments: "",
    spentOn: "2026-11-30",
  })

  addWikiPage({
    projectId: project.id,
    title: "Start",
    authorId: ANN.id,
    text: "Welcome to the project wiki.",
    updatedOn: at(15),
  })
  addWikiPage({
    projectId: project.id,
    title: "GuidesSetup",
    authorId: BOT.id,
    parentTitle: "Start",
    version: 3,
    text: "Install the server, then run the setup.",
    updatedOn: at(16),
  })
  addWikiPage({
    projectId: secret.id,
    title: "Plan",
    authorId: ANN.id,
    text: "The secret plan.",
    updatedOn: at(17),
  })

  return {
    users,
    projects,
    issues,
    timeEntries,
    wikiPages,
    versions,
    categories,
    memberships,
    trackers,
    statuses,
    priorities,
    activities,
    roles,
    state,
    seen,
    addProject,
    addIssue,
    addTimeEntry,
    addWikiPage,
    uploads,
    extraAttachments,
    addAttachment(input: {
      readonly filename: string
      readonly data: Uint8Array
      readonly contentType?: string
      readonly description?: string
      readonly authorId?: number
    }) {
      const attachment: FakeAttachment = {
        id: nextId(),
        filename: input.filename,
        filesize: input.data.byteLength,
        contentType: input.contentType ?? "application/octet-stream",
        description: input.description ?? "",
        authorId: input.authorId ?? BOT.id,
        createdOn: now(),
        data: input.data,
      }
      extraAttachments.set(attachment.id, attachment)
      return attachment
    },
    attachment: attachmentOf,
    get url() {
      return origin
    },
    get answerOrigin() {
      return answerOrigin
    },
    fail(path: string, injected: Injected, method = "GET") {
      failures.set(`${method} ${path}`, injected)
    },
    calls: (path: string) => seen.filter((request) => request.apiPath === path),
    bodyOf(method: string, path: string): Record<string, unknown> {
      const call = seen
        .filter((request) => request.method === method && request.apiPath === path)
        .at(-1)
      if (call === undefined) throw new Error(`${method} ${path} was not called`)
      return JSON.parse(call.body.toString("utf8") || "{}") as Record<string, unknown>
    },
    async listen(): Promise<string> {
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
      origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}${base}`
      return origin
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
}

export type FakeRedmine = ReturnType<typeof createFakeRedmine>
