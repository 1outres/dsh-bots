import { describe, expect, it } from "vitest"
import { brokerSetup } from "../../../dsh-bot-core/test/connectors-support"
import { createOwnChanges } from "../../src/connector-google/host/calendar/own"
import {
  calendarConnector,
  driveConnector,
  gmailConnector,
} from "../../src/connector-google/host/connectors"
import { GOOGLE_ENDPOINTS } from "../../src/connector-google/host/endpoints"
import { createGoogle } from "../../src/connector-google/host/google"
import { CALENDAR_SCOPES, DRIVE_SCOPES, GMAIL_SCOPES } from "../../src/connector-google/host/scopes"
import { DRIVE_LIMITS } from "./support"

const google = createGoogle(GOOGLE_ENDPOINTS)

const SPEC = {
  gmail: {
    allow: [
      "search",
      "get_thread",
      "get_message",
      "get_attachment",
      "save_message",
      "list_labels",
      "modify_labels",
      "create_label",
      "update_label",
      "list_drafts",
      "get_draft",
      "create_draft",
      "update_draft",
      "list_filters",
    ],
    ask: [
      "send",
      "reply",
      "forward",
      "trash",
      "untrash",
      "delete_draft",
      "send_draft",
      "delete_label",
      "create_filter",
      "delete_filter",
    ],
  },
  gdrive: {
    allow: [
      "search",
      "list_folder",
      "get_file",
      "read_file",
      "read_spreadsheet",
      "list_drives",
      "list_permissions",
      "save_file",
      "create_folder",
      "create_document",
      "copy_file",
      "update_private_file",
      "move_private_file",
    ],
    ask: [
      "update_file",
      "move_file",
      "trash_file",
      "untrash_file",
      "share_file",
      "update_permission",
      "remove_permission",
    ],
  },
  gcal: {
    allow: [
      "list_calendars",
      "list_events",
      "get_event",
      "search_events",
      "freebusy",
      "create_personal_event",
      "update_personal_event",
    ],
    ask: ["create_event_with_attendees", "update_event", "delete_event", "respond"],
  },
} as const

describe("the Google connectors", () => {
  it("have the spec's tools and default permissions, and bot-core adds accounts and the event tools", () => {
    const { catalog } = brokerSetup()
    const connectors = [
      gmailConnector(google),
      calendarConnector(google, createOwnChanges(Date.now, 1)),
      driveConnector(google, DRIVE_LIMITS),
    ]
    for (const connector of connectors) catalog.register(connector)
    for (const connector of connectors) {
      const spec = SPEC[connector.id as keyof typeof SPEC]
      const byPermission = (permission: string) =>
        connector.tools
          .filter((tool) => tool.permission === permission)
          .map((tool) => tool.name)
          .sort()
      expect(byPermission("allow")).toEqual([...spec.allow].sort())
      expect(byPermission("ask")).toEqual([...spec.ask].sort())
      expect(byPermission("disallow")).toEqual([])
      expect(connector.sessions).toBe(connector.id === "gmail" ? "main" : "working")
      expect(connector.minimumSpec).toBeUndefined()
      expect(connector.preparation).toBeUndefined()
    }
    for (const name of ["delete_message", "vacation", "send_as", "quick_add", "delete_calendar"]) {
      expect(catalog.tools().some((entry) => entry.tool.name === name)).toBe(false)
    }
    for (const tool of [
      "reply",
      "forward",
      "trash",
      "untrash",
      "delete_draft",
      "send_draft",
      "delete_label",
      "delete_filter",
    ]) {
      expect(catalog.tool("gmail", tool)?.tool.snapshot).toBeTypeOf("function")
    }
    expect(catalog.tool("gmail", "send_draft")?.tool.recheck).toBeTypeOf("function")
    expect(catalog.tool("gmail", "save_message")?.tool.files).toBe("write")
    expect(catalog.tool("gmail", "save_message")?.tool.description).toContain("gmail_get_message")
    expect(catalog.tool("gmail", "get_message")?.tool.description).toContain(
      "It is not marked as read.",
    )
    expect(catalog.tool("gmail", "create_draft")?.tool.description).toBe(
      "Save a draft (plain text). It is not sent: the user sends it from Gmail, or you send it with gmail_send_draft (asks first; the draft is removed after sending).",
    )
    expect(catalog.tool("gmail", "send")?.tool.description).toContain(
      "To send a saved draft, use gmail_send_draft instead of sending a copy.",
    )
    for (const tool of ["update_event", "delete_event", "respond"]) {
      expect(catalog.tool("gcal", tool)?.tool.snapshot).toBeTypeOf("function")
    }
    for (const tool of [
      "update_file",
      "move_file",
      "trash_file",
      "untrash_file",
      "share_file",
      "update_permission",
      "remove_permission",
    ]) {
      expect(catalog.tool("gdrive", tool)?.tool.snapshot).toBeTypeOf("function")
      expect(catalog.tool("gdrive", tool)?.tool.recheck).toBeTypeOf("function")
    }
  })

  it("share one Google account between Gmail, Calendar and Drive", () => {
    const drive = driveConnector(google, DRIVE_LIMITS)
    expect(drive.id).toBe("gdrive")
    expect(drive.name).toBe("Google Drive")
    expect(drive.subjects).toEqual(["bot", "workspace"])
    expect(drive.sessions).toBe("working")
    expect(drive.connections).toEqual({
      kind: "oauth",
      provider: "google",
      scopes: [...DRIVE_SCOPES],
    })
    expect([...DRIVE_SCOPES]).toEqual(["https://www.googleapis.com/auth/drive"])
  })

  it("write files only where a bot may, and ask a Workspace before it uploads", () => {
    const { catalog } = brokerSetup()
    catalog.register(driveConnector(google, DRIVE_LIMITS))
    const save = catalog.tool("gdrive", "save_file")?.tool
    expect(save?.files).toBe("write")
    expect(save?.readOnly).toBeUndefined()
    const upload = catalog.tool("gdrive", "upload_file")?.tool
    expect(upload?.permission).toEqual({ bot: "allow", workspace: "ask" })
    expect(upload?.files).toBeUndefined()
    for (const name of [
      "search",
      "list_folder",
      "get_file",
      "read_file",
      "read_spreadsheet",
      "list_drives",
      "list_permissions",
    ]) {
      expect(catalog.tool("gdrive", name)?.tool.readOnly).toBe(true)
    }
    expect(catalog.tool("gdrive", "save_file")?.tool.readOnly).toBeUndefined()
  })

  it("give Gmail no From parameter, because Gmail does not use send-as", () => {
    const { catalog } = brokerSetup()
    catalog.register(gmailConnector(google))
    for (const name of ["send", "reply", "forward", "create_draft", "update_draft"]) {
      const schema = catalog.tool("gmail", name)?.schema
      expect(schema).toBeDefined()
      const properties = (schema ?? {}) as {
        readonly properties?: Readonly<Record<string, unknown>>
      }
      expect(Object.keys(properties.properties ?? {})).not.toContain("from")
    }
  })

  it("ask for Gmail (modify and filters) and Calendar (events, the calendar list, free/busy) only", () => {
    expect(gmailConnector(google).connections).toEqual({
      kind: "oauth",
      provider: "google",
      scopes: [...GMAIL_SCOPES],
    })
    expect(GMAIL_SCOPES).not.toContain("https://mail.google.com/")
    expect(calendarConnector(google, createOwnChanges(Date.now, 1)).connections).toMatchObject({
      kind: "oauth",
    })
    const calendar = calendarConnector(google, createOwnChanges(Date.now, 1)).connections
    expect(calendar?.kind === "oauth" ? calendar.scopes : []).toEqual([
      "https://www.googleapis.com/auth/calendar.events",
      "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
      "https://www.googleapis.com/auth/calendar.freebusy",
    ])
    expect(CALENDAR_SCOPES).toHaveLength(3)
  })
})
