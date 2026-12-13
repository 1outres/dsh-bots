import { describe, expect, it } from "vitest"
import { ANN, BOT_KEY } from "./support/fake-redmine"
import {
  actionResult,
  approve,
  ask,
  outputOf,
  type RedmineSetup,
  redmineSetup,
  run,
} from "./support/setup"

const WORKSPACE = "/home/bot/workspace"

interface Call {
  readonly tool: string
  readonly args: Record<string, unknown>
}

const ALLOW_CALLS: readonly Call[] = [
  { tool: "search", args: { query: "login" } },
  { tool: "list_issues", args: { project: "website" } },
  { tool: "get_issue", args: { issue_id: 1 } },
  { tool: "list_projects", args: {} },
  { tool: "get_project", args: { project: "website" } },
  { tool: "list_members", args: { project: "website" } },
  { tool: "list_versions", args: { project: "website" } },
  { tool: "list_choices", args: { kind: "statuses" } },
  { tool: "list_time_entries", args: {} },
  { tool: "list_wiki_pages", args: { project: "website" } },
  { tool: "get_wiki_page", args: { project: "website", title: "Start" } },
  { tool: "upload_file", args: { path: "secret.txt" } },
  { tool: "get_attachment", args: { attachment: "10", path: "screen.png" } },
]

const ASK_CALLS: readonly Call[] = [
  { tool: "create_issue", args: { project: "website", subject: "From the secret test" } },
  { tool: "update_issue", args: { issue_id: 2, subject: "A new title" } },
  { tool: "add_note", args: { issue_id: 2, notes: "A note, @ann." } },
  { tool: "log_time", args: { issue_id: 2, spent_on: "2026-12-07", hours: 1 } },
  { tool: "update_time_entry", args: { time_entry_id: 1, hours: 2 } },
  { tool: "write_wiki_page", args: { project: "website", title: "Start", text: "More words." } },
  { tool: "delete_time_entry", args: { time_entry_id: 3 } },
  { tool: "delete_wiki_page", args: { project: "website", title: "GuidesSetup" } },
  { tool: "delete_issue", args: { issue_id: 4 } },
]

async function everything(setup: RedmineSetup): Promise<unknown[]> {
  const seen: unknown[] = []
  for (const entry of ALLOW_CALLS) {
    seen.push({ tool: entry.tool, output: outputOf(await run(setup, entry.tool, entry.args)) })
  }
  for (const entry of ASK_CALLS) {
    const action = await ask(setup, entry.tool, entry.args)
    seen.push({
      tool: entry.tool,
      preview: action.preview,
      snapshot: action.snapshot,
      args: action.args,
    })
    const done = await approve(setup, action.id)
    seen.push({ tool: entry.tool, status: done.status, output: actionResult(done) })
  }
  setup.fake.fail("/issues/2.json", { status: 422, errors: ["Subject cannot be blank"] }, "PUT")
  const failing = await ask(setup, "update_issue", { issue_id: 2, subject: "A new title" })
  const failed = await approve(setup, failing.id)
  seen.push({ tool: "update_issue", status: failed.status })
  return seen
}

describe("the account's API key", () => {
  it("never appears in a result, a preview, a snapshot, an error or a saved file", async () => {
    const setup = await redmineSetup()
    await setup.ready()
    setup.environment.files.set(`${WORKSPACE}/secret.txt`, new Uint8Array([1, 2, 3]))
    const response = await fetch(`${setup.fake.url}/users/current.json`, {
      headers: { "x-redmine-api-key": BOT_KEY },
    })
    expect(await response.text()).toContain(BOT_KEY)

    const seen = await everything(setup)
    const files = [...setup.environment.files.entries()]
    const shown = JSON.stringify({
      seen,
      files,
      panel: setup.panel.snapshot(),
      log: setup.log,
    })
    expect(shown).not.toContain(BOT_KEY)
    expect(shown).not.toContain(ANN.apiKey)
  })

  it("keeps Redmine's user endpoints out of the calls", async () => {
    const setup = await redmineSetup()
    await setup.ready()
    setup.environment.files.set(`${WORKSPACE}/secret.txt`, new Uint8Array([1, 2, 3]))
    await everything(setup)
    expect(setup.fake.seen.some((request) => request.apiPath === "/users.json")).toBe(false)
    expect(setup.fake.seen.some((request) => /^\/users\/\d+\.json$/.test(request.apiPath))).toBe(
      false,
    )
  })
})
