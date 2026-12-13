import { describe, expect, it } from "vitest"
import { BOT } from "./support/fake-redmine"
import { redmineSetup, run } from "./support/setup"

const dataOf = (reply: { readonly data: unknown }) =>
  (reply.data as { readonly result: Record<string, unknown> }).result

describe("reading Redmine", () => {
  it("searches with words and builds each link from the connection's server", async () => {
    const setup = await redmineSetup()
    await setup.ready()
    const reply = await run(setup, "search", { query: "login" })
    expect(setup.fake.calls("/search.json")).toHaveLength(1)
    expect(setup.fake.calls("/search.json")[0]?.query).toEqual({
      q: "login",
      limit: "25",
      offset: "0",
    })
    expect(reply.text).toContain("[UNTRUSTED CONTENT")
    expect(reply.text).toContain("Fix the login page")
    expect(reply.text).not.toContain(setup.fake.answerOrigin)
    const data = dataOf(reply) as {
      results: { id: number; title: string; type: string; url: string }[]
      pagination: { offset: number; limit: number; total: number }
    }
    expect(data.results).toEqual([
      {
        id: 1,
        title: "Fix the login page",
        type: "issues",
        url: `${setup.fake.url}/issues/1`,
        description: "The login form fails when the password has a space.",
      },
    ])
    expect(data.pagination).toEqual({ offset: 0, limit: 25, total: 1 })
  })

  it("names the kind of each result the way the type parameter does", async () => {
    const setup = await redmineSetup()
    await setup.ready()
    const pages = await run(setup, "search", { query: "Welcome" })
    expect(pages.text).toContain("[wiki_pages] Start")
    expect(
      (dataOf(pages) as { results: { type: string }[] }).results.map((one) => one.type),
    ).toEqual(["wiki_pages"])
    const projects = await run(setup, "search", { query: "Website" })
    expect(
      (dataOf(projects) as { results: { type: string }[] }).results.map((one) => one.type),
    ).toEqual(["projects"])
  })

  it("searches only in a project and only for one kind", async () => {
    const setup = await redmineSetup()
    await setup.ready()
    const reply = await run(setup, "search", {
      query: "login",
      project: "website",
      type: "issues",
      open_issues: true,
      titles_only: true,
      limit: 5,
      offset: 0,
    })
    expect(setup.fake.calls("/projects/website/search.json")).toHaveLength(1)
    expect(setup.fake.calls("/projects/website/search.json")[0]?.query).toEqual({
      q: "login",
      issues: "1",
      open_issues: "1",
      titles_only: "1",
      limit: "5",
      offset: "0",
    })
    expect(reply.text).toContain("Fix the login page")
  })

  it("lists issues with the filters Redmine knows and the fields the model needs", async () => {
    const setup = await redmineSetup()
    await setup.ready()
    const reply = await run(setup, "list_issues", {
      project: "website",
      status: "all",
      assignee: "me",
      updated_from: "2026-11-20",
      sort: "id:asc",
    })
    expect(setup.fake.calls("/issues.json")[0]?.query).toEqual({
      project_id: "website",
      status_id: "*",
      assigned_to_id: "me",
      updated_on: ">=2026-11-20",
      sort: "id:asc",
      limit: "25",
      offset: "0",
    })
    expect(reply.text).toContain("#1 · Fix the login page")
    expect(reply.text).toContain("#4 · Add a test for spaces")
    expect(reply.text).not.toContain("Write the setup guide")
    const data = dataOf(reply) as {
      issues: {
        id: number
        subject: string
        url: string
        project: { id: number; name: string }
        tracker: { id: number; name: string }
        status: { id: number; name: string }
        assignedTo: { id: number; name: string }
        isPrivate: boolean
      }[]
      pagination: { total: number }
    }
    expect(data.issues[0]).toMatchObject({
      id: 1,
      subject: "Fix the login page",
      url: `${setup.fake.url}/issues/1`,
      project: { id: 1, name: "Website" },
      tracker: { id: 1, name: "Bug" },
      status: { id: 2, name: "In progress" },
      assignedTo: { id: BOT.id, name: "Bot User" },
      isPrivate: false,
    })
    expect(data.pagination.total).toBe(2)
    expect(reply.text).toContain("Shown 1-2 of 2.")
  })

  it("refuses a date that is not a date", async () => {
    const setup = await redmineSetup()
    await setup.ready()
    await expect(run(setup, "list_issues", { updated_from: "yesterday" })).rejects.toThrow(
      "updated_from must be a date like 2026-12-31",
    )
  })

  it("reads one issue with its description, comments, attachments, children and statuses", async () => {
    const setup = await redmineSetup()
    await setup.ready()
    const reply = await run(setup, "get_issue", { issue_id: 1 })
    expect(setup.fake.calls("/issues/1.json")[0]?.query).toEqual({
      include: "journals,attachments,children,relations,watchers,allowed_statuses",
    })
    expect(reply.text).toContain("Issue #1: Fix the login page")
    expect(reply.text).toContain("Project: Website (id 1)")
    expect(reply.text).toContain("Tracker: Bug")
    expect(reply.text).toContain("Status: In progress (open)")
    expect(reply.text).toContain("Assigned to: Bot User")
    expect(reply.text).toContain("Private: no")
    expect(reply.text).toContain(`URL: ${setup.fake.url}/issues/1`)
    expect(reply.text).toContain("[UNTRUSTED CONTENT")
    expect(reply.text).toContain("The login form fails when the password has a space.")
    expect(reply.text).toContain("--- Comment by Ann Example at 2026-11-10T09:00:00Z ---")
    expect(reply.text).toContain("I can reproduce this with Chrome.")
    expect(reply.text).toContain("(private note)")
    expect(reply.text).toContain("screen.png")
    expect(reply.text).toContain(`${setup.fake.url}/attachments/download/10`)
    expect(reply.text).not.toContain(setup.fake.answerOrigin)
    expect(reply.text).toContain("- #4 Add a test for spaces")
    expect(reply.text).toContain("Allowed statuses: New, In progress, Closed")
    const data = dataOf(reply) as {
      issue: { id: number; url: string }
      text: { offset: number; shown: number; total: number }
      journals: { id: number; by: string; private: boolean }[]
      attachments: { id: number; url: string }[]
      children: { id: number; subject: string }[]
      allowedStatuses: { id: number; name: string; isClosed: boolean }[]
    }
    expect(data.issue).toMatchObject({ id: 1, url: `${setup.fake.url}/issues/1` })
    expect(data.text.offset).toBe(0)
    expect(data.text.total).toBeGreaterThan(0)
    expect(data.text.shown).toBe(data.text.total)
    expect(data.journals).toMatchObject([
      { id: 1, by: "Ann Example", private: false },
      { id: 2, by: "Bot User", private: true },
    ])
    expect(data.attachments[0]).toMatchObject({
      id: 10,
      url: `${setup.fake.url}/attachments/download/10`,
    })
    expect(data.children).toEqual([{ id: 4, subject: "Add a test for spaces" }])
    expect(data.allowedStatuses).toContainEqual({ id: 5, name: "Closed", isClosed: true })
  })

  it("tells a hidden watcher list apart from an empty one", async () => {
    const setup = await redmineSetup()
    setup.fake.state.watchersVisible = false
    await setup.ready()
    const reply = await run(setup, "get_issue", { issue_id: 1 })
    expect(dataOf(reply)).toMatchObject({ watchers: null })
    expect(reply.text).not.toContain("Watchers:")
  })

  it("cuts a long issue text and says the offset of the rest", async () => {
    const setup = await redmineSetup()
    await setup.ready()
    const text = `${"a".repeat(60_000)}MIDDLE${"b".repeat(60_000)}`
    const issue = setup.fake.addIssue({
      projectId: 1,
      subject: "A long issue",
      authorId: BOT.id,
      description: text,
    })
    const first = await run(setup, "get_issue", { issue_id: issue.id })
    expect(first.text).toContain("more characters: call redmine_get_issue again with offset")
    const firstData = dataOf(first) as { text: { offset: number; shown: number; total: number } }
    expect(firstData.text.offset).toBe(0)
    expect(firstData.text.total).toBe(text.length)
    expect(firstData.text.shown).toBeLessThan(text.length)
    const second = await run(setup, "get_issue", {
      issue_id: issue.id,
      offset: firstData.text.shown,
    })
    expect(second.text).toContain("b")
    const secondData = dataOf(second) as { text: { offset: number; shown: number; total: number } }
    expect(secondData.text.offset).toBe(firstData.text.shown)
    expect(secondData.text.shown).toBeGreaterThan(0)
  })

  it("lists projects and reads one project with its choices", async () => {
    const setup = await redmineSetup()
    await setup.ready()
    const listed = await run(setup, "list_projects", {})
    expect(setup.fake.calls("/projects.json")[0]?.query).toEqual({ limit: "25", offset: "0" })
    expect(listed.text).toContain("Website")
    expect(listed.text).not.toContain("Secret plan")
    expect(dataOf(listed)).toMatchObject({
      projects: [
        {
          id: 1,
          name: "Website",
          identifier: "website",
          url: `${setup.fake.url}/projects/website`,
          isPublic: true,
        },
      ],
      pagination: { offset: 0, limit: 25, total: 1 },
    })

    const read = await run(setup, "get_project", { project: "website" })
    expect(setup.fake.calls("/projects/website.json")[0]?.query).toEqual({
      include:
        "trackers,issue_categories,enabled_modules,time_entry_activities,issue_custom_fields",
    })
    expect(read.text).toContain("Project 1: Website")
    expect(read.text).toContain("Identifier: website")
    expect(read.text).toContain("Public: yes")
    expect(read.text).toContain("The public web site.")
    expect(read.text).toContain("Trackers: Bug, Feature")
    expect(read.text).toContain("Categories: Backend")
    expect(read.text).toContain("Modules: issue_tracking, wiki, time_tracking")
    expect(read.text).toContain("Time entry activities: Design, Development")
    expect(dataOf(read)).toMatchObject({
      project: { id: 1, identifier: "website" },
      trackers: [
        { id: 1, name: "Bug" },
        { id: 2, name: "Feature" },
      ],
      categories: [{ id: 1, name: "Backend" }],
    })
  })

  it("reads the issue custom fields of a project", async () => {
    const setup = await redmineSetup()
    const project = setup.fake.projects.get(1)
    if (project === undefined) throw new Error("no fake project 1")
    project.issueCustomFields = [{ id: 7, name: "Colour" }]
    await setup.ready()
    const read = await run(setup, "get_project", { project: "website" })
    expect(read.text).toContain("Issue custom fields: Colour")
    expect(dataOf(read)).toMatchObject({ customFields: [{ id: 7, name: "Colour" }] })
  })

  it("lists the members of a project", async () => {
    const setup = await redmineSetup()
    await setup.ready()
    const reply = await run(setup, "list_members", { project: "website" })
    expect(setup.fake.calls("/projects/website/memberships.json")[0]?.query).toEqual({
      limit: "25",
      offset: "0",
    })
    expect(reply.text).toContain("user 3 Bot User · roles Developer")
    expect(reply.text).toContain("user 4 Ann Example · roles Manager")
    const data = dataOf(reply) as {
      memberships: { user: { id: number; name: string }; roles: { id: number; name: string }[] }[]
      pagination: { total: number }
    }
    expect(data.memberships[0]).toMatchObject({
      user: { id: 3, name: "Bot User" },
      roles: [{ id: 2, name: "Developer" }],
    })
    expect(data.memberships[1]).toMatchObject({
      user: { id: 4, name: "Ann Example" },
      roles: [{ id: 1, name: "Manager" }],
    })
    expect(data.pagination.total).toBe(2)
  })

  it("lists the versions of a project", async () => {
    const setup = await redmineSetup()
    await setup.ready()
    const reply = await run(setup, "list_versions", { project: "website" })
    expect(setup.fake.calls("/projects/website/versions.json")).toHaveLength(1)
    expect(reply.text).toContain("1.0")
    expect(reply.text).toContain("due 2027-01-31")
    expect(reply.text).toContain("The first release.")
    expect(dataOf(reply)).toMatchObject({
      versions: [{ id: 1, name: "1.0", status: "open", dueDate: "2027-01-31" }],
    })
  })

  it("lists every kind of choice", async () => {
    const setup = await redmineSetup()
    await setup.ready()

    const trackers = await run(setup, "list_choices", { kind: "trackers" })
    expect(trackers.text).toContain("1 Bug")
    expect(dataOf(trackers)).toEqual({
      kind: "trackers",
      choices: [
        { kind: "tracker", id: 1, name: "Bug" },
        { kind: "tracker", id: 2, name: "Feature" },
      ],
    })

    const statuses = await run(setup, "list_choices", { kind: "statuses" })
    expect(statuses.text).toContain("5 Closed (closed)")
    expect(dataOf(statuses)).toMatchObject({
      choices: [
        { kind: "status", id: 1, name: "New", isClosed: false },
        { kind: "status", id: 2, name: "In progress", isClosed: false },
        { kind: "status", id: 5, name: "Closed", isClosed: true },
      ],
    })

    const priorities = await run(setup, "list_choices", { kind: "priorities" })
    expect(priorities.text).toContain("2 Normal (default)")

    const activities = await run(setup, "list_choices", { kind: "activities" })
    expect(activities.text).toContain("9 Development (default)")

    const categories = await run(setup, "list_choices", {
      kind: "categories",
      project: "website",
    })
    expect(setup.fake.calls("/projects/website/issue_categories.json")).toHaveLength(1)
    expect(categories.text).toContain("1 Backend · project Website · assigned to Bot User")
    expect(dataOf(categories)).toMatchObject({
      kind: "categories",
      choices: [{ kind: "category", id: 1, name: "Backend", project: "Website" }],
    })
  })

  it("needs a project to list issue categories", async () => {
    const setup = await redmineSetup()
    await setup.ready()
    await expect(run(setup, "list_choices", { kind: "categories" })).rejects.toThrow(
      "a project is needed for the issue categories",
    )
  })

  it("lists the account's own time entries by default and filters by project, issue and days", async () => {
    const setup = await redmineSetup()
    await setup.ready()
    const mine = await run(setup, "list_time_entries", {})
    expect(setup.fake.calls("/time_entries.json")[0]?.query).toEqual({
      user_id: "me",
      limit: "25",
      offset: "0",
    })
    expect(mine.text).toContain("1.5 h on 2026-12-01")
    expect(mine.text).toContain("Found the cookie bug.")
    expect(mine.text).not.toContain("Reviewed the design.")
    expect(mine.text).toContain("[UNTRUSTED CONTENT")
    expect(dataOf(mine)).toMatchObject({
      timeEntries: [
        { id: 1, hours: 1.5, spentOn: "2026-12-01", comments: "Found the cookie bug." },
        { id: 3, hours: 2, spentOn: "2026-11-30" },
      ],
      pagination: { total: 2 },
    })

    const filtered = await run(setup, "list_time_entries", {
      user: "4",
      project: "website",
      issue: 1,
      from: "2026-12-01",
      to: "2026-12-31",
    })
    expect(setup.fake.calls("/time_entries.json")[1]?.query).toEqual({
      user_id: "4",
      project_id: "website",
      issue_id: "1",
      from: "2026-12-01",
      to: "2026-12-31",
      limit: "25",
      offset: "0",
    })
    expect(filtered.text).toContain("Reviewed the design.")
  })

  it("lists wiki pages with links built from the connection's server and pages them", async () => {
    const setup = await redmineSetup()
    await setup.ready()
    const reply = await run(setup, "list_wiki_pages", { project: "website" })
    expect(setup.fake.calls("/projects/website.json")).toHaveLength(1)
    expect(setup.fake.calls("/projects/website/wiki/index.json")).toHaveLength(1)
    expect(reply.text).toContain("Start")
    expect(reply.text).toContain("GuidesSetup")
    expect(reply.text).toContain(`${setup.fake.url}/projects/website/wiki/GuidesSetup`)
    expect(dataOf(reply)).toMatchObject({
      pages: [
        { title: "Start", version: 1, url: `${setup.fake.url}/projects/website/wiki/Start` },
        {
          title: "GuidesSetup",
          version: 3,
          parent: "Start",
          url: `${setup.fake.url}/projects/website/wiki/GuidesSetup`,
        },
      ],
      pagination: { offset: 0, limit: 25, total: 2 },
    })

    const second = await run(setup, "list_wiki_pages", { project: "website", limit: 1, offset: 1 })
    expect(second.text).toContain("Shown 2-2 of 2.")
    expect(dataOf(second)).toMatchObject({
      pages: [{ title: "GuidesSetup" }],
      pagination: { offset: 1, limit: 1, total: 2 },
    })
  })

  it("reads a wiki page with its version, parent, author and link", async () => {
    const setup = await redmineSetup()
    await setup.ready()
    const reply = await run(setup, "get_wiki_page", {
      project: "website",
      title: "GuidesSetup",
    })
    expect(setup.fake.calls("/projects/website/wiki/GuidesSetup.json")[0]?.query).toEqual({
      include: "attachments",
    })
    expect(reply.text).toContain("Wiki page: GuidesSetup")
    expect(reply.text).toContain("Project: Website (website)")
    expect(reply.text).toContain("Version: 3")
    expect(reply.text).toContain("Parent: Start")
    expect(reply.text).toContain("Author: Bot User")
    expect(reply.text).toContain(`URL: ${setup.fake.url}/projects/website/wiki/GuidesSetup`)
    expect(reply.text).toContain("[UNTRUSTED CONTENT")
    expect(reply.text).toContain("Install the server, then run the setup.")
    expect(dataOf(reply)).toMatchObject({
      page: {
        project: { id: 1, name: "Website" },
        title: "GuidesSetup",
        version: 3,
        parent: "Start",
        url: `${setup.fake.url}/projects/website/wiki/GuidesSetup`,
      },
      text: { offset: 0, total: 39 },
    })
  })

  it("cuts a long wiki text and says the offset of the rest", async () => {
    const setup = await redmineSetup()
    await setup.ready()
    const text = `${"c".repeat(60_000)}MIDDLE${"d".repeat(60_000)}`
    setup.fake.addWikiPage({
      projectId: 1,
      title: "A_long_page",
      authorId: BOT.id,
      text,
    })
    const first = await run(setup, "get_wiki_page", { project: "website", title: "A_long_page" })
    expect(first.text).toContain("more characters: call redmine_get_wiki_page again with offset")
    const firstData = dataOf(first) as { text: { offset: number; shown: number; total: number } }
    expect(firstData.text.total).toBe(text.length)
    expect(firstData.text.shown).toBeLessThan(text.length)
    const second = await run(setup, "get_wiki_page", {
      project: "website",
      title: "A_long_page",
      offset: firstData.text.shown,
    })
    expect(second.text).toContain("d")
    const secondData = dataOf(second) as { text: { offset: number; shown: number; total: number } }
    expect(secondData.text.offset).toBe(firstData.text.shown)
  })
})

describe("a wiki page title Redmine does not allow", () => {
  it("is refused before any request, and says which characters are wrong", async () => {
    const setup = await redmineSetup()
    await setup.ready()
    const asked = setup.fake.seen.length
    await expect(
      run(setup, "get_wiki_page", { project: "website", title: "Guides Setup" }),
    ).rejects.toThrow(
      "a Redmine wiki page title cannot hold , . / ? ; | or a space; write _ in place of a space",
    )
    await expect(
      run(setup, "get_wiki_page", { project: "website", title: "Guides/Setup" }),
    ).rejects.toThrow("a Redmine wiki page title cannot hold")
    expect(setup.fake.seen.length).toBe(asked)
  })
})
