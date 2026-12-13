import type { ConnectorDefaultPermission, ConnectorPermission } from "@loutres/dsh-bot-core"
import { describe, expect, it } from "vitest"
import { brokerSetup } from "../../../dsh-bot-core/test/connectors-support"
import { outlineConnector } from "../../src/connector-outline/host/connector"

const defaultOf = (
  permission: ConnectorDefaultPermission,
  subject: "bot" | "workspace",
): ConnectorPermission => (typeof permission === "string" ? permission : permission[subject])

const ALLOW = [
  "search",
  "get_document",
  "list_documents",
  "list_drafts",
  "list_collections",
  "get_collection",
  "list_comments",
  "create_draft",
  "update_draft",
]

const BOT_ALLOW = [...ALLOW, "upload_attachment", "get_attachment"]

const ASK = [
  "create_document",
  "update_document",
  "publish_document",
  "move_document",
  "archive_document",
  "restore_document",
  "delete_document",
  "create_comment",
  "update_comment",
  "delete_comment",
]

const connector = outlineConnector({
  maxUploadBytes: 1_000_000,
  maxDownloadBytes: 20 * 1024 * 1024,
})
const toolOf = (name: string) => {
  const found = connector.tools.find((tool) => tool.name === name)
  if (found === undefined) throw new Error(`no tool ${name}`)
  return found
}

describe("the Outline connector", () => {
  it("has the spec's tools and default permissions, for the Main session, as a credential account", () => {
    const byPermission = (permission: string, subject: "bot" | "workspace" = "bot") =>
      connector.tools
        .filter((tool) => subject === "bot" || tool.files === undefined)
        .filter((tool) => defaultOf(tool.permission, subject) === permission)
        .map((tool) => tool.name)
        .sort()
    expect(byPermission("allow")).toEqual([...BOT_ALLOW].sort())
    expect(byPermission("ask")).toEqual([...ASK].sort())
    expect(byPermission("disallow")).toEqual([])
    expect(byPermission("allow", "workspace")).toEqual([...ALLOW].sort())
    expect(byPermission("ask", "workspace")).toEqual([...ASK, "upload_attachment"].sort())
    expect(defaultOf(toolOf("upload_attachment").permission, "bot")).toBe("allow")
    expect(defaultOf(toolOf("upload_attachment").permission, "workspace")).toBe("ask")
    expect(defaultOf(toolOf("get_attachment").permission, "bot")).toBe("allow")
    expect(connector).toMatchObject({
      id: "outline",
      name: "Outline",
      subjects: ["bot", "workspace"],
      sessions: "main",
      connections: { kind: "credential", provider: "outline" },
    })
    const { catalog } = brokerSetup()
    catalog.register(connector)
    expect(catalog.get("outline")?.tools).toHaveLength(BOT_ALLOW.length + ASK.length)
  })

  it("reads the target of every Ask tool for its preview and checks it again before acting", () => {
    for (const name of ASK) {
      expect(toolOf(name).snapshot, name).toBeTypeOf("function")
      expect(toolOf(name).recheck, name).toBeTypeOf("function")
    }
    for (const name of ALLOW) {
      expect(toolOf(name).snapshot, name).toBeUndefined()
      expect(toolOf(name).recheck, name).toBeUndefined()
    }
  })

  it("keeps the tool that saves files out of the sessions of a Workspace", () => {
    const { catalog } = brokerSetup()
    catalog.register(connector)
    expect(catalog.tool("outline", "get_attachment")?.tool.files).toBe("write")
    expect(catalog.tool("outline", "upload_attachment")?.tool.files).toBeUndefined()
  })

  it("tells the model which tool changes a private draft and which one a document others see", () => {
    expect(toolOf("create_draft").description).toContain("private draft")
    expect(toolOf("create_draft").description).toContain("outline_publish_document")
    expect(toolOf("update_draft").description).toContain("outline_update_document")
    expect(toolOf("update_document").description).toContain("outline_update_draft")
    expect(toolOf("create_document").description).toContain("outline_create_draft")
    for (const name of ["create_draft", "update_draft", "create_document", "update_document"]) {
      expect(toolOf(name).description, name).toContain("Outline markdown")
      expect(toolOf(name).description, name).toContain("notif")
    }
    expect(toolOf("create_comment").description).toContain("notif")
    for (const name of ["create_draft", "update_document", "create_comment"]) {
      expect(toolOf(name).description, name).toContain("group mention")
    }
    expect(toolOf("list_drafts").description).toContain("outline_get_document")
    expect(toolOf("upload_attachment").description).toContain("markdown")
    expect(toolOf("upload_attachment").description).toContain(
      "any member of the workspace who has its link can download it",
    )
    expect(toolOf("upload_attachment").description).not.toContain("nobody sees")
  })
})
