import { describe, expect, it } from "vitest"
import { brokerSetup } from "../../../dsh-bot-core/test/connectors-support"
import { redmineConnector } from "../../src/connector-redmine/host/connector"

const READ = [
  "search",
  "list_issues",
  "get_issue",
  "list_projects",
  "get_project",
  "list_members",
  "list_versions",
  "list_choices",
  "list_time_entries",
  "list_wiki_pages",
  "get_wiki_page",
]

const WRITE_ALLOW = ["upload_file", "get_attachment"]

const ASK = [
  "create_issue",
  "update_issue",
  "add_note",
  "delete_issue",
  "log_time",
  "update_time_entry",
  "delete_time_entry",
  "write_wiki_page",
  "delete_wiki_page",
]

const DOCUMENT_TOOLS = ["get_issue", "get_wiki_page"]

const connector = redmineConnector({ maxUploadBytes: 5_242_880, maxDownloadBytes: 20_971_520 })
const toolOf = (name: string) => {
  const found = connector.tools.find((tool) => tool.name === name)
  if (found === undefined) throw new Error(`no tool ${name}`)
  return found
}

describe("the Redmine connector", () => {
  it("has the read tools and the file tools allowed, and the other write tools on ask", () => {
    expect(connector.tools.map((tool) => tool.name).sort()).toEqual(
      [...READ, ...WRITE_ALLOW, ...ASK].sort(),
    )
    for (const name of READ) {
      const tool = toolOf(name)
      expect(tool.permission, name).toBe("allow")
      expect(tool.readOnly, name).toBe(true)
      expect(tool.snapshot, name).toBeUndefined()
      expect(tool.recheck, name).toBeUndefined()
      expect(tool.files, name).toBeUndefined()
    }
    expect(toolOf("upload_file").permission).toEqual({ bot: "allow", workspace: "ask" })
    expect(toolOf("get_attachment").permission).toBe("allow")
    expect(toolOf("get_attachment").files).toBe("write")
    for (const name of ASK) {
      const tool = toolOf(name)
      expect(tool.permission, name).toBe("ask")
      expect(tool.readOnly, name).toBeUndefined()
      expect(tool.snapshot, name).toBeTypeOf("function")
      expect(tool.files, name).toBeUndefined()
    }
    for (const name of ASK.filter((name) => name !== "log_time")) {
      expect(toolOf(name).recheck, name).toBeTypeOf("function")
    }
  })

  it("has the connector metadata of a credential connector for the Main session", () => {
    expect(connector).toMatchObject({
      id: "redmine",
      name: "Redmine",
      subjects: ["bot", "workspace"],
      sessions: "main",
      connections: { kind: "credential", provider: "redmine" },
    })
    const { catalog } = brokerSetup()
    catalog.register(connector)
    expect(catalog.get("redmine")?.tools).toHaveLength(
      READ.length + WRITE_ALLOW.length + ASK.length,
    )
  })

  it("gives a long issue or wiki page its own larger result and keeps lists at 64,000 characters", () => {
    for (const name of DOCUMENT_TOOLS) {
      expect(toolOf(name).maxResultChars, name).toBe(100_000)
    }
    for (const name of READ.filter((tool) => !DOCUMENT_TOOLS.includes(tool))) {
      expect(toolOf(name).maxResultChars, name).toBe(64_000)
    }
  })

  it("tells the model that the text it reads is outside data", () => {
    for (const name of READ) {
      expect(toolOf(name).description, name).toContain("outside data")
    }
  })

  it("tells the model how to write, and to write mentions only when the user asks", () => {
    const description = connector.description
    if (description === undefined) throw new Error("the Redmine connector has no description")
    expect(description.en).toContain("Follow the format of the text you read")
    expect(description.en).toContain("If you cannot tell, write short sentences and lists.")
    expect(description.en).toContain("Write @login mentions only when the user asks.")
    expect(description.ja).toContain("短い文と箇条書き")
    expect(description.ja).toContain("メンションは、ユーザに頼まれたときだけ")
  })

  it("says in the write tools that Redmine may email people", () => {
    for (const name of [
      "create_issue",
      "update_issue",
      "add_note",
      "log_time",
      "write_wiki_page",
    ]) {
      expect(toolOf(name).description, name).toContain("may email")
    }
  })
})
