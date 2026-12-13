import { describe, expect, it } from "vitest"
import { ANN, BOT } from "./support/fake-redmine"
import {
  actionResult,
  approve,
  ask,
  failureOf,
  fakeIssue,
  fakeProject,
  fieldsOf,
  outputOf,
  redmineSetup,
  run,
} from "./support/setup"

const WORKSPACE = "/home/bot/workspace"

async function world() {
  const setup = await redmineSetup()
  await setup.ready()
  return setup
}

async function tokenOf(setup: Awaited<ReturnType<typeof redmineSetup>>, name: string) {
  setup.environment.files.set(`${WORKSPACE}/${name}`, new Uint8Array([1, 2, 3]))
  const uploaded = outputOf(await run(setup, "upload_file", { path: name }))
  return (uploaded.data as { token: string }).token
}

describe("creating an issue", () => {
  it("asks with the project, the choices and the people a mention notifies", async () => {
    const setup = await world()
    const token = await tokenOf(setup, "screen.png")
    const action = await ask(setup, "create_issue", {
      project: "website",
      subject: "New bug",
      description: "Please look at this, @ann.",
      tracker_id: 1,
      status_id: 2,
      assigned_to_id: ANN.id,
      is_private: true,
      attachments: [{ token, filename: "screen.png", content_type: "image/png" }],
    })
    expect(setup.fake.calls("/issues.json")).toEqual([])
    expect(action.preview.title).toBe("Create a Redmine issue?")
    expect(action.preview.body).toBe("Please look at this, @ann.")
    expect(action.preview.fields.find((field) => field.label !== "Account")).toEqual({
      label: "Subject",
      value: "New bug",
    })
    expect(fieldsOf(action)).toMatchObject({
      Subject: "New bug",
      Project: "Website (public)",
      Tracker: "Bug",
      Status: "In progress",
      "Assigned to": "Ann Example",
      Private: "yes",
      Attachments: "screen.png",
      "Mentions (notified)": "@ann",
      Emails: "Redmine may email the project members and watchers",
    })

    const done = await approve(setup, action.id)
    expect(done.status.state).toBe("succeeded")
    expect(setup.fake.bodyOf("POST", "/issues.json")).toEqual({
      issue: {
        project_id: "website",
        subject: "New bug",
        description: "Please look at this, @ann.",
        tracker_id: 1,
        status_id: 2,
        assigned_to_id: ANN.id,
        is_private: true,
        uploads: [{ token, filename: "screen.png", content_type: "image/png" }],
      },
    })
    const made = [...setup.fake.issues.values()].find((issue) => issue.subject === "New bug")
    expect(made?.isPrivate).toBe(true)
    expect(made?.attachments[0]?.filename).toBe("screen.png")
    expect(actionResult(done).text).toMatch(
      /^Created #\d+ · New bug · project Website · tracker Bug · status In progress · assigned to Ann Example · private · http:\/\/127\.0\.0\.1:\d+\/issues\/\d+ · attachments screen\.png$/,
    )
  })

  it("does not create when the project stops being public while it waits", async () => {
    const setup = await world()
    const action = await ask(setup, "create_issue", { project: "website", subject: "New bug" })
    fakeProject(setup, 1).isPublic = false
    const done = await approve(setup, action.id)
    expect(failureOf(done)).toBe(
      "the project's public state changed since it was shown for approval; who can see the issue changed",
    )
    expect(setup.fake.calls("/issues.json")).toEqual([])
  })
})

describe("changing an issue", () => {
  it("asks with the current values, the new values and the people a mention notifies", async () => {
    const setup = await world()
    const action = await ask(setup, "update_issue", {
      issue_id: 2,
      status_id: 1,
      assigned_to_id: BOT.id,
      notes: "Back to work, @ann.",
    })
    expect(action.preview.title).toBe("Change this Redmine issue?")
    expect(action.preview.body).toBeUndefined()
    expect(fieldsOf(action)).toMatchObject({
      Issue: "#2 Write the setup guide",
      Project: "Website",
      Updated: "2026-11-21T09:00:00Z",
      Status: "Closed → New",
      "Assigned to": "Ann Example → Bot User",
      Note: "Back to work, @ann.",
      "Mentions (notified)": "@ann",
      Emails: "Redmine may email the project members and watchers",
    })

    const done = await approve(setup, action.id)
    expect(done.status.state).toBe("succeeded")
    expect(setup.fake.bodyOf("PUT", "/issues/2.json")).toEqual({
      issue: { status_id: 1, assigned_to_id: BOT.id, notes: "Back to work, @ann." },
    })
    expect(actionResult(done).text).toMatch(
      /^Changed #2 · Write the setup guide · project Website · tracker Feature · status New · assigned to Bot User · http:\/\/127\.0\.0\.1:\d+\/issues\/2 · changed Status New, Assigned to Bot User$/,
    )
  })

  it("shows a new description in the body of the card", async () => {
    const setup = await world()
    const action = await ask(setup, "update_issue", { issue_id: 1, description: "New words" })
    expect(action.preview.body).toBe("New words")
    expect(fieldsOf(action)).toMatchObject({
      Description: "replaced; the new text is below the fields",
    })
  })

  it("refuses to change an issue that someone else changed", async () => {
    const setup = await world()
    const action = await ask(setup, "update_issue", { issue_id: 2, subject: "New title" })
    fakeIssue(setup, 2).updatedOn = "2026-12-01T00:00:00Z"
    const done = await approve(setup, action.id)
    expect(failureOf(done)).toBe(
      "the issue changed since it was shown for approval (updated 2026-11-21T09:00:00Z, now 2026-12-01T00:00:00Z); read it again",
    )
    expect(fakeIssue(setup, 2).subject).toBe("Write the setup guide")
  })

  it("wants at least one field, a note or an attachment", async () => {
    const setup = await world()
    await expect(ask(setup, "update_issue", { issue_id: 2 })).rejects.toThrow(
      "give at least one field to change, a note or an attachment",
    )
  })
})

describe("writing a note", () => {
  it("asks with the issue and the note's privacy, then writes it", async () => {
    const setup = await world()
    const action = await ask(setup, "add_note", {
      issue_id: 1,
      notes: "Thanks, @ann.",
      private_notes: true,
    })
    expect(action.preview.title).toBe("Write a comment on this Redmine issue?")
    expect(action.preview.body).toBe("Thanks, @ann.")
    expect(fieldsOf(action)).toMatchObject({
      Issue: "#1 Fix the login page",
      Project: "Website",
      "Private issue": "no",
      "Private note": "yes",
      "Mentions (notified)": "@ann",
      Emails: "Redmine may email the project members and watchers",
    })

    const done = await approve(setup, action.id)
    expect(done.status.state).toBe("succeeded")
    expect(setup.fake.bodyOf("PUT", "/issues/1.json")).toEqual({
      issue: { notes: "Thanks, @ann.", private_notes: true },
    })
    const journal = fakeIssue(setup, 1).journals.at(-1)
    expect(journal?.notes).toBe("Thanks, @ann.")
    expect(journal?.privateNotes).toBe(true)
    expect(actionResult(done).text).toContain("Wrote a comment on #1 · Fix the login page")
  })

  it("writes even when someone else changed the issue, because the note keeps its meaning", async () => {
    const setup = await world()
    const action = await ask(setup, "add_note", { issue_id: 1, notes: "Still true." })
    fakeIssue(setup, 1).updatedOn = "2026-12-01T00:00:00Z"
    expect((await approve(setup, action.id)).status.state).toBe("succeeded")
  })

  it("stops when the issue becomes private while it waits", async () => {
    const setup = await world()
    const action = await ask(setup, "add_note", { issue_id: 1, notes: "For everyone." })
    fakeIssue(setup, 1).isPrivate = true
    const done = await approve(setup, action.id)
    expect(failureOf(done)).toBe(
      "the issue is more private or more open now; who can see the note changed",
    )
  })
})

describe("deleting an issue", () => {
  it("asks with the child issues and the hours that go too, then deletes them", async () => {
    const setup = await world()
    const action = await ask(setup, "delete_issue", { issue_id: 1 })
    expect(action.preview.title).toBe("Delete this Redmine issue?")
    expect(fieldsOf(action)).toMatchObject({
      Issue: "#1 Fix the login page",
      Project: "Website",
      "Child issues (also deleted)": "1",
      "Total spent hours (also deleted)": "4.5",
    })

    const done = await approve(setup, action.id)
    expect(done.status.state).toBe("succeeded")
    expect(setup.fake.issues.has(1)).toBe(false)
    expect(setup.fake.issues.has(4)).toBe(false)
    expect(setup.fake.timeEntries.has(1)).toBe(false)
    expect(setup.fake.timeEntries.has(2)).toBe(false)
    expect(actionResult(done).text).toContain("Deleted #1 · Fix the login page")
  })

  it("stops when someone else changed the issue while it waited", async () => {
    const setup = await world()
    const action = await ask(setup, "delete_issue", { issue_id: 1 })
    fakeIssue(setup, 1).updatedOn = "2026-12-01T00:00:00Z"
    const done = await approve(setup, action.id)
    expect(failureOf(done)).toBe(
      "the issue changed since it was shown for approval (updated 2026-11-20T09:00:00Z, now 2026-12-01T00:00:00Z); read it again",
    )
    expect(setup.fake.issues.has(1)).toBe(true)
  })
})

describe("the watchers of an issue", () => {
  it("changes them with the watcher endpoints and shows the names in the card", async () => {
    const setup = await world()
    const action = await ask(setup, "update_issue", {
      issue_id: 2,
      add_watchers: [ANN.id],
      remove_watchers: [BOT.id],
    })
    expect(fieldsOf(action)).toMatchObject({ Watchers: "Bot User → Ann Example" })

    const done = await approve(setup, action.id)
    expect(done.status.state).toBe("succeeded")
    expect(setup.fake.bodyOf("POST", "/issues/2/watchers.json")).toEqual({ user_id: ANN.id })
    const removed = setup.fake.calls("/issues/2/watchers/3.json")
    expect(removed.map((call) => call.method)).toEqual(["DELETE"])
    expect(fakeIssue(setup, 2).watchers).toEqual([ANN.id])
    expect(actionResult(done).text).toContain("changed Watchers Ann Example")
  })

  it("does not send the watcher key of a new issue on change", async () => {
    const setup = await world()
    const action = await ask(setup, "update_issue", { issue_id: 2, add_watchers: [ANN.id] })
    await approve(setup, action.id)
    expect(setup.fake.calls("/issues/2/watchers.json")).toHaveLength(1)
    expect(setup.fake.calls("/issues/2.json").some((call) => call.method === "PUT")).toBe(false)
  })

  it("sends the watcher key with an issue that has other changes", async () => {
    const setup = await world()
    const action = await ask(setup, "update_issue", {
      issue_id: 2,
      subject: "A new title",
      add_watchers: [ANN.id],
    })
    await approve(setup, action.id)
    expect(setup.fake.bodyOf("PUT", "/issues/2.json")).toEqual({
      issue: { subject: "A new title" },
    })
    expect(fakeIssue(setup, 2).watchers).toEqual([BOT.id, ANN.id])
  })

  it("refuses to add someone who already watches, or to remove someone who does not", async () => {
    const setup = await world()
    await expect(
      ask(setup, "update_issue", { issue_id: 2, add_watchers: [BOT.id] }),
    ).rejects.toThrow("Bot User already watches this issue")
    await expect(
      ask(setup, "update_issue", { issue_id: 2, remove_watchers: [ANN.id] }),
    ).rejects.toThrow("Ann Example does not watch this issue")
    expect(setup.fake.calls("/issues/2/watchers.json")).toEqual([])
    expect(fakeIssue(setup, 2).watchers).toEqual([BOT.id])
  })

  it("refuses to change watchers that Redmine does not send", async () => {
    const setup = await world()
    setup.fake.state.watchersVisible = false
    await expect(
      ask(setup, "update_issue", { issue_id: 2, add_watchers: [ANN.id] }),
    ).rejects.toThrow(
      "Redmine did not send the watchers of this issue; the role of this account needs View watchers",
    )
    expect(setup.fake.calls("/issues/2/watchers.json")).toEqual([])
  })

  it("adds the watchers of a new issue, after its author", async () => {
    const setup = await world()
    const action = await ask(setup, "create_issue", {
      project: "website",
      subject: "Watch this",
      watcher_ids: [ANN.id],
    })
    expect(fieldsOf(action)).toMatchObject({ Watchers: "Ann Example" })
    const done = await approve(setup, action.id)
    expect(done.status.state).toBe("succeeded")
    expect(setup.fake.bodyOf("POST", "/issues.json")).toEqual({
      issue: { project_id: "website", subject: "Watch this", watcher_user_ids: [ANN.id] },
    })
    const made = [...setup.fake.issues.values()].find((issue) => issue.subject === "Watch this")
    expect(made?.watchers).toEqual([BOT.id, ANN.id])
  })
})

describe("the fields of a new or changed issue", () => {
  it("stores the parent, the custom fields and the watchers of a new issue", async () => {
    const setup = await world()
    const action = await ask(setup, "create_issue", {
      project: "website",
      subject: "A child issue",
      parent_issue_id: 1,
      custom_fields: [{ id: 7, value: "blue" }],
      watcher_ids: [ANN.id],
    })
    const done = await approve(setup, action.id)
    expect(done.status.state).toBe("succeeded")
    const made = [...setup.fake.issues.values()].find((issue) => issue.subject === "A child issue")
    expect(made?.parentId).toBe(1)
    expect(made?.customFields).toEqual([{ id: 7, value: "blue" }])
    expect(made?.watchers).toEqual([BOT.id, ANN.id])
  })

  it("stores the parent and the custom fields of a changed issue", async () => {
    const setup = await world()
    const action = await ask(setup, "update_issue", {
      issue_id: 2,
      parent_issue_id: 1,
      custom_fields: [{ id: 7, value: "green" }],
    })
    expect(fieldsOf(action)).toMatchObject({
      Parent: "none → #1",
      "Custom fields": "none → 7: green",
    })
    const done = await approve(setup, action.id)
    expect(done.status.state).toBe("succeeded")
    expect(fakeIssue(setup, 2).parentId).toBe(1)
    expect(fakeIssue(setup, 2).customFields).toEqual([{ id: 7, value: "green" }])
  })
})

describe("the card of a change", () => {
  it("shows the current status, the assignee and the privacy, also when they stay", async () => {
    const setup = await world()
    const action = await ask(setup, "update_issue", { issue_id: 2, subject: "Another title" })
    expect(fieldsOf(action)).toMatchObject({
      Status: "Closed",
      "Assigned to": "Ann Example",
      Private: "no",
    })
  })

  it("refuses a blank subject", async () => {
    const setup = await world()
    await expect(ask(setup, "update_issue", { issue_id: 2, subject: "  " })).rejects.toThrow(
      "subject must not be blank",
    )
    await expect(ask(setup, "create_issue", { project: "website", subject: "" })).rejects.toThrow(
      "subject must not be blank",
    )
  })
})
