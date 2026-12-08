import { describe, expect, it } from "vitest"
import {
  actionResult,
  approve,
  ask,
  failureOf,
  fakeTimeEntry,
  fieldsOf,
  redmineSetup,
} from "./support/setup"

async function world() {
  const setup = await redmineSetup()
  await setup.ready()
  return setup
}

describe("logging time", () => {
  it("asks with the issue, the day, the hours and the activity, then logs it", async () => {
    const setup = await world()
    const action = await ask(setup, "log_time", {
      issue_id: 1,
      spent_on: "2026-12-05",
      hours: 2.5,
      activity_id: 8,
      comments: "Reviewed the fix.",
    })
    expect(action.preview.title).toBe("Log time in Redmine?")
    expect(fieldsOf(action)).toMatchObject({
      Issue: "#1 Fix the login page",
      Project: "Website",
      Date: "2026-12-05",
      Hours: "2.5",
      Activity: "Design",
      Comments: "Reviewed the fix.",
    })

    const done = await approve(setup, action.id)
    expect(done.status.state).toBe("succeeded")
    expect(setup.fake.bodyOf("POST", "/time_entries.json")).toEqual({
      time_entry: {
        issue_id: 1,
        spent_on: "2026-12-05",
        hours: 2.5,
        activity_id: 8,
        comments: "Reviewed the fix.",
      },
    })
    expect(actionResult(done).text).toBe(
      "Logged 2.5 hours on 2026-12-05 for issue #1 (Fix the login page).",
    )
  })

  it("logs time on a project when there is no issue", async () => {
    const setup = await world()
    const action = await ask(setup, "log_time", {
      project: "website",
      spent_on: "2026-12-06",
      hours: 1,
    })
    expect(fieldsOf(action)).toMatchObject({ Project: "Website", Hours: "1" })
    const done = await approve(setup, action.id)
    expect(setup.fake.bodyOf("POST", "/time_entries.json")).toEqual({
      time_entry: { project_id: "website", spent_on: "2026-12-06", hours: 1 },
    })
    expect(actionResult(done).text).toBe("Logged 1 hours on 2026-12-06 for project Website.")
  })

  it("sends no project when the time is for an issue", async () => {
    const setup = await world()
    const action = await ask(setup, "log_time", {
      issue_id: 1,
      project: "website",
      spent_on: "2026-12-05",
      hours: 2,
    })
    const done = await approve(setup, action.id)
    expect(done.status.state).toBe("succeeded")
    expect(setup.fake.bodyOf("POST", "/time_entries.json")).toEqual({
      time_entry: { issue_id: 1, spent_on: "2026-12-05", hours: 2 },
    })
    const created = [...setup.fake.timeEntries.values()].find(
      (entry) => entry.issueId === 1 && entry.hours === 2 && entry.spentOn === "2026-12-05",
    )
    expect(created?.projectId).toBe(1)
  })

  it("wants an issue or a project", async () => {
    const setup = await world()
    await expect(ask(setup, "log_time", { spent_on: "2026-12-05", hours: 1 })).rejects.toThrow(
      "give issue_id or project",
    )
  })
})

describe("changing a time entry", () => {
  it("asks with the old and new values, then changes the entry", async () => {
    const setup = await world()
    const action = await ask(setup, "update_time_entry", {
      time_entry_id: 1,
      hours: 2,
      comments: "Found it, and fixed it.",
    })
    expect(action.preview.title).toBe("Change this Redmine time entry?")
    expect(fieldsOf(action)).toMatchObject({
      Entry: "#1",
      Project: "Website",
      Issue: "#1 Fix the login page",
      Hours: "1.5 → 2",
      Comments: "Found the cookie bug. → Found it, and fixed it.",
    })

    const done = await approve(setup, action.id)
    expect(done.status.state).toBe("succeeded")
    expect(setup.fake.bodyOf("PUT", "/time_entries/1.json")).toEqual({
      time_entry: { hours: 2, comments: "Found it, and fixed it." },
    })
    expect(actionResult(done).text).toBe(
      "Changed 2 hours on 2026-12-01 for issue #1 (Fix the login page).",
    )
  })

  it("compares a comment as it is and shows it on one line", async () => {
    const setup = await world()
    fakeTimeEntry(setup, 1).comments = "Found it.\nFixed it."
    const same = await ask(setup, "update_time_entry", {
      time_entry_id: 1,
      hours: 2,
      comments: "Found it.\nFixed it.",
    })
    expect(fieldsOf(same)).not.toHaveProperty("Comments")

    const action = await ask(setup, "update_time_entry", {
      time_entry_id: 1,
      comments: "Found it.\nFixed it!",
    })
    expect(fieldsOf(action)).toMatchObject({
      Comments: "Found it. Fixed it. → Found it. Fixed it!",
    })
    const done = await approve(setup, action.id)
    expect(done.status.state).toBe("succeeded")
    expect(setup.fake.bodyOf("PUT", "/time_entries/1.json")).toEqual({
      time_entry: { comments: "Found it.\nFixed it!" },
    })
    expect(fakeTimeEntry(setup, 1).comments).toBe("Found it.\nFixed it!")
  })

  it("refuses to change an entry that someone else changed", async () => {
    const setup = await world()
    const before = fakeTimeEntry(setup, 1).updatedOn
    const action = await ask(setup, "update_time_entry", { time_entry_id: 1, hours: 2 })
    fakeTimeEntry(setup, 1).updatedOn = "2026-12-01T10:00:00Z"
    const done = await approve(setup, action.id)
    expect(failureOf(done)).toBe(
      `the time entry changed since it was shown for approval (updated ${before}, now 2026-12-01T10:00:00Z); read it again`,
    )
    expect(fakeTimeEntry(setup, 1).hours).toBe(1.5)
  })

  it("wants at least one field to change", async () => {
    const setup = await world()
    await expect(ask(setup, "update_time_entry", { time_entry_id: 1 })).rejects.toThrow(
      "give at least one field to change",
    )
  })
})

describe("deleting a time entry", () => {
  it("asks with the entry, then deletes it", async () => {
    const setup = await world()
    const action = await ask(setup, "delete_time_entry", { time_entry_id: 3 })
    expect(action.preview.title).toBe("Delete this Redmine time entry?")
    expect(fieldsOf(action)).toMatchObject({
      Entry: "#3",
      Project: "Website",
      Issue: "#2 Write the setup guide",
      Hours: "2",
      Date: "2026-11-30",
    })

    const done = await approve(setup, action.id)
    expect(done.status.state).toBe("succeeded")
    expect(setup.fake.timeEntries.has(3)).toBe(false)
    expect(actionResult(done).text).toBe(
      "Deleted time entry 2 hours on 2026-11-30 for issue #2 (Write the setup guide).",
    )
  })

  it("refuses to delete an entry that someone else changed", async () => {
    const setup = await world()
    const action = await ask(setup, "delete_time_entry", { time_entry_id: 3 })
    fakeTimeEntry(setup, 3).updatedOn = "2026-12-01T10:00:00Z"
    const done = await approve(setup, action.id)
    expect(failureOf(done)).toContain("the time entry changed since it was shown for approval")
    expect(setup.fake.timeEntries.has(3)).toBe(true)
  })
})
