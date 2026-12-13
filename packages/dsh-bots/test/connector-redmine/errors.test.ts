import { describe, expect, it } from "vitest"
import { settle } from "../../../dsh-bot-core/test/connectors-support"
import { replyOf } from "../../src/connector-redmine/host/redmine/api"
import { BOT, BOT_KEY } from "./support/fake-redmine"
import { redmineSetup, run } from "./support/setup"

describe("Redmine's errors", () => {
  it("marks the account for a new key on 401 and says so", async () => {
    const setup = await redmineSetup()
    const view = await setup.ready()
    setup.fake.users.delete(BOT.id)
    await expect(run(setup, "list_projects", {})).rejects.toThrow(
      "Redmine did not accept the key (HTTP 401). The user must enter the key again in the bot's Connectors settings.",
    )
    await settle()
    expect(setup.connectionStore.get(view.id)?.status).toBe("needs-reauth")
  })

  it("keeps the account on 403 and names both causes of a 403", async () => {
    const setup = await redmineSetup()
    const view = await setup.ready()
    setup.fake.state.apiEnabled = false
    await expect(run(setup, "list_projects", {})).rejects.toThrow(
      "Redmine: this account cannot see this, or its role does not allow this (or the module is off in the project).",
    )
    expect(setup.connectionStore.get(view.id)?.status).toBe("active")
  })

  it("says the same for a 403 about a page the account cannot see", async () => {
    const setup = await redmineSetup()
    await setup.ready()
    setup.fake.fail("/issues/1.json", { status: 403 })
    await expect(run(setup, "get_issue", { issue_id: 1 })).rejects.toThrow(
      "Redmine: this account cannot see this, or its role does not allow this (or the module is off in the project).",
    )
  })

  it("says that a 404 is missing or not visible", async () => {
    const setup = await redmineSetup()
    await setup.ready()
    await expect(run(setup, "get_issue", { issue_id: 999 })).rejects.toThrow(
      "Redmine: not found, or this account cannot see it.",
    )
  })

  it("says that a 409 means someone else changed the page", async () => {
    const setup = await redmineSetup()
    await setup.ready()
    setup.fake.fail("/issues.json", { status: 409 })
    await expect(run(setup, "list_issues", {})).rejects.toThrow(
      "Redmine: someone else changed this page. Read it again, then change it.",
    )
  })

  it("joins the sentences of a 422", async () => {
    const setup = await redmineSetup()
    await setup.ready()
    setup.fake.fail("/issues.json", {
      status: 422,
      errors: ["Subject cannot be blank", "Tracker is not included in the list"],
    })
    await expect(run(setup, "list_issues", {})).rejects.toThrow(
      "Redmine: Subject cannot be blank; Tracker is not included in the list",
    )
  })

  it("gives the seconds to wait on 429 and 503 without waiting", async () => {
    const setup = await redmineSetup()
    await setup.ready()
    setup.fake.fail("/issues.json", {
      status: 429,
      headers: { "retry-after": "17" },
    })
    await expect(run(setup, "list_issues", {})).rejects.toThrow(
      "Redmine: too many requests. Try again in 17 seconds.",
    )
    setup.fake.fail("/issues.json", {
      status: 503,
      headers: { "retry-after": "3" },
    })
    await expect(run(setup, "list_issues", {})).rejects.toThrow(
      "Redmine: the server is busy. Try again in 3 seconds.",
    )
  })

  it("says where a redirect goes and to check the server URL", async () => {
    const setup = await redmineSetup()
    await setup.ready()
    setup.fake.fail("/issues.json", {
      status: 302,
      location: "https://redmine.example.com/issues.json",
    })
    await expect(run(setup, "list_issues", {})).rejects.toThrow(
      "Redmine answered with a redirect (HTTP 302) to https://redmine.example.com/issues.json. Check the server URL of this account.",
    )
  })

  it("says when an answer is not JSON", async () => {
    const setup = await redmineSetup()
    await setup.ready()
    setup.fake.fail("/issues.json", {
      status: 500,
      body: "<html>oops</html>",
      contentType: "text/html",
    })
    await expect(run(setup, "list_issues", {})).rejects.toThrow(
      "Redmine answered HTTP 500 without JSON it could read.",
    )
  })

  it("names the field of an answer whose shape is wrong, without the answer itself", async () => {
    const setup = await redmineSetup()
    await setup.ready()
    setup.fake.fail("/issues.json", {
      status: 200,
      body: JSON.stringify({ issues: "no", total_count: 0, offset: 0, limit: 25 }),
      contentType: "application/json",
    })
    await expect(run(setup, "list_issues", {})).rejects.toThrow(
      "Redmine's answer to /issues.json did not have the expected shape: issues: invalid_type.",
    )
  })

  it("refuses an answer that bot-core cut at 32 MiB", () => {
    expect(() =>
      replyOf("/issues.json", {
        status: 200,
        headers: {},
        body: new Uint8Array(),
        truncated: true,
      }),
    ).toThrow("Redmine's answer was larger than 32 MiB; ask for less (a smaller limit).")
  })

  it("never puts the API key in a tool result, an error, a log or the account view", async () => {
    const setup = await redmineSetup()
    const view = await setup.ready()
    const response = await fetch(`${setup.fake.url}/users/current.json`, {
      headers: { "x-redmine-api-key": BOT_KEY },
    })
    expect(await response.text()).toContain(BOT_KEY)

    const replies = await Promise.all([
      run(setup, "search", { query: "login" }),
      run(setup, "list_issues", { project: "website" }),
      run(setup, "get_issue", { issue_id: 1 }),
      run(setup, "list_projects", {}),
      run(setup, "get_project", { project: "website" }),
      run(setup, "list_members", { project: "website" }),
      run(setup, "list_versions", { project: "website" }),
      run(setup, "list_choices", { kind: "statuses" }),
      run(setup, "list_time_entries", {}),
      run(setup, "list_wiki_pages", { project: "website" }),
      run(setup, "get_wiki_page", { project: "website", title: "Start" }),
    ])
    const shown = JSON.stringify({ replies, view, panel: setup.panel.snapshot(), log: setup.log })
    expect(shown).not.toContain(BOT_KEY)
    expect(setup.fake.seen.some((request) => request.apiPath === "/users.json")).toBe(false)
    expect(setup.fake.seen.some((request) => /^\/users\/\d+\.json$/.test(request.apiPath))).toBe(
      false,
    )
  })
})
