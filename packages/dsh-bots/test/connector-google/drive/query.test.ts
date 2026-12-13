import { describe, expect, it } from "vitest"
import { folderQuery, searchQuery } from "../../../src/connector-google/host/drive/query"

describe("searchQuery", () => {
  it("leaves out the trash when nothing else is asked", () => {
    expect(searchQuery({})).toBe("trashed = false")
  })

  it("looks for trashed files only when trashed is true", () => {
    expect(searchQuery({ trashed: true })).toBe("trashed = true")
  })

  it("joins every condition with and", () => {
    expect(
      searchQuery({
        text: "budget",
        name: "plan",
        kind: "document",
        folder_id: "folder-1",
        modified_after: "2026-01-02",
        owned_by_me: true,
        query: "starred = true",
      }),
    ).toBe(
      "fullText contains 'budget' and name contains 'plan' and mimeType = 'application/vnd.google-apps.document' and 'folder-1' in parents and modifiedTime > '2026-01-02T00:00:00.000Z' and 'me' in owners and starred = true and trashed = false",
    )
  })

  it("quotes the values of the text and name conditions, escaping single quotes", () => {
    expect(searchQuery({ text: "it's here" })).toBe(
      "fullText contains 'it\\'s here' and trashed = false",
    )
    expect(searchQuery({ name: "o'brien" })).toBe("name contains 'o\\'brien' and trashed = false")
  })

  it("asks for each kind by its type", () => {
    expect(searchQuery({ kind: "spreadsheet" })).toBe(
      "mimeType = 'application/vnd.google-apps.spreadsheet' and trashed = false",
    )
    expect(searchQuery({ kind: "presentation" })).toBe(
      "mimeType = 'application/vnd.google-apps.presentation' and trashed = false",
    )
    expect(searchQuery({ kind: "folder" })).toBe(
      "mimeType = 'application/vnd.google-apps.folder' and trashed = false",
    )
    expect(searchQuery({ kind: "pdf" })).toBe("mimeType = 'application/pdf' and trashed = false")
  })

  it("asks for plain files as everything that is not a folder or a Google editor format", () => {
    expect(searchQuery({ kind: "file" })).toBe(
      "mimeType != 'application/vnd.google-apps.folder' and mimeType != 'application/vnd.google-apps.document' and mimeType != 'application/vnd.google-apps.spreadsheet' and mimeType != 'application/vnd.google-apps.presentation' and trashed = false",
    )
  })

  it("keeps a date and a full time as they are given", () => {
    expect(searchQuery({ modified_after: "2026-01-02T03:04:05.000Z" })).toBe(
      "modifiedTime > '2026-01-02T03:04:05.000Z' and trashed = false",
    )
  })

  it("refuses a date it cannot read", () => {
    expect(() => searchQuery({ modified_after: "yesterday" })).toThrow(
      "modified_after must be a date such as 2026-01-02 or an ISO 8601 time",
    )
  })

  it("keeps only the condition it is given for owned_by_me", () => {
    expect(searchQuery({ owned_by_me: false })).toBe("trashed = false")
    expect(searchQuery({ owned_by_me: true })).toBe("'me' in owners and trashed = false")
  })
})

describe("folderQuery", () => {
  it("asks for the children of a folder that are not in the trash", () => {
    expect(folderQuery("folder-1")).toBe("'folder-1' in parents and trashed = false")
  })

  it("quotes the folder id", () => {
    expect(folderQuery("it's")).toBe("'it\\'s' in parents and trashed = false")
  })
})
