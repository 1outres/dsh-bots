import { describe, expect, it } from "vitest"
import {
  conversionTypeOf,
  DRIVE_KINDS,
  exportMediaType,
  exportOptionsOf,
  isGoogleFormat,
  kindOf,
  readMethodOf,
  textMediaType,
} from "../../../src/connector-google/host/drive/formats"

describe("kindOf", () => {
  const cases: readonly [string, string][] = [
    ["application/vnd.google-apps.document", "document"],
    ["application/vnd.google-apps.spreadsheet", "spreadsheet"],
    ["application/vnd.google-apps.presentation", "presentation"],
    ["application/vnd.google-apps.folder", "folder"],
    ["application/vnd.google-apps.drawing", "google"],
    ["application/vnd.google-apps.form", "google"],
    ["application/vnd.google-apps.shortcut", "google"],
    ["application/pdf", "pdf"],
    ["text/plain", "file"],
    ["application/vnd.openxmlformats-officedocument.wordprocessingml.document", "file"],
    ["", "file"],
  ]
  for (const [mimeType, expected] of cases) {
    it(`names ${mimeType === "" ? "an empty type" : mimeType} ${expected}`, () => {
      expect(kindOf(mimeType)).toBe(expected)
    })
  }

  it("offers exactly the kinds search accepts", () => {
    expect([...DRIVE_KINDS]).toEqual([
      "document",
      "spreadsheet",
      "presentation",
      "folder",
      "google",
      "pdf",
      "file",
    ])
  })
})

describe("isGoogleFormat", () => {
  it("recognises every Google format", () => {
    expect(isGoogleFormat("application/vnd.google-apps.document")).toBe(true)
    expect(isGoogleFormat("application/vnd.google-apps.folder")).toBe(true)
    expect(isGoogleFormat("application/vnd.google-apps.unknown")).toBe(true)
  })

  it("refuses other types, including a type that only starts the same way", () => {
    expect(isGoogleFormat("application/pdf")).toBe(false)
    expect(isGoogleFormat("application/vnd.google-apps")).toBe(false)
    expect(isGoogleFormat("")).toBe(false)
  })
})

describe("exportOptionsOf", () => {
  it("gives the formats of a document", () => {
    expect(
      exportOptionsOf("application/vnd.google-apps.document")?.map((option) => option.extension),
    ).toEqual(["pdf", "docx", "md", "txt", "odt", "html"])
  })

  it("gives the formats of a spreadsheet", () => {
    expect(
      exportOptionsOf("application/vnd.google-apps.spreadsheet")?.map((option) => option.extension),
    ).toEqual(["xlsx", "pdf", "csv", "ods"])
  })

  it("gives the formats of a presentation", () => {
    expect(
      exportOptionsOf("application/vnd.google-apps.presentation")?.map(
        (option) => option.extension,
      ),
    ).toEqual(["pptx", "pdf", "txt", "odp"])
  })

  it("gives nothing for a folder, a form or a plain file", () => {
    expect(exportOptionsOf("application/vnd.google-apps.folder")).toBeUndefined()
    expect(exportOptionsOf("application/vnd.google-apps.form")).toBeUndefined()
    expect(exportOptionsOf("text/plain")).toBeUndefined()
  })
})

describe("exportMediaType", () => {
  const cases: readonly [string, string, string][] = [
    ["application/vnd.google-apps.document", "pdf", "application/pdf"],
    ["application/vnd.google-apps.document", "md", "text/markdown"],
    ["application/vnd.google-apps.document", "html", "text/html"],
    [
      "application/vnd.google-apps.spreadsheet",
      "xlsx",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ],
    ["application/vnd.google-apps.spreadsheet", "csv", "text/csv"],
    [
      "application/vnd.google-apps.presentation",
      "pptx",
      "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    ],
    ["application/vnd.google-apps.presentation", "txt", "text/plain"],
  ]
  for (const [mimeType, extension, expected] of cases) {
    it(`exports ${mimeType} as ${extension} with ${expected}`, () => {
      expect(exportMediaType(mimeType, extension)).toBe(expected)
    })
  }

  it("refuses a format the kind does not offer", () => {
    expect(() => exportMediaType("application/vnd.google-apps.document", "xlsx")).toThrow(
      "a document is exported as pdf, docx, md, txt, odt or html",
    )
    expect(() => exportMediaType("application/pdf", "pdf")).toThrow(
      "only Google formats are exported in other formats",
    )
  })
})

describe("textMediaType", () => {
  const text: readonly string[] = [
    "text/plain",
    "text/markdown",
    "text/csv",
    "text/html; charset=utf-8",
    "application/json",
    "application/xml",
    "application/x-yaml",
    "application/javascript",
    "application/x-ndjson",
  ]
  for (const mimeType of text) {
    it(`reads ${mimeType} as text`, () => {
      expect(textMediaType(mimeType)).toBe(true)
    })
  }

  const binary: readonly string[] = ["", "application/pdf", "image/png", "application/zip"]
  for (const mimeType of binary) {
    it(`does not read ${mimeType === "" ? "an empty type" : mimeType} as text`, () => {
      expect(textMediaType(mimeType)).toBe(false)
    })
  }
})

describe("readMethodOf", () => {
  it("exports a document as markdown", () => {
    expect(readMethodOf("application/vnd.google-apps.document")).toEqual({
      kind: "export",
      mediaType: "text/markdown",
    })
  })

  it("exports a presentation as plain text", () => {
    expect(readMethodOf("application/vnd.google-apps.presentation")).toEqual({
      kind: "export",
      mediaType: "text/plain",
    })
  })

  it("sends a spreadsheet to read_spreadsheet", () => {
    expect(readMethodOf("application/vnd.google-apps.spreadsheet")).toEqual({
      kind: "spreadsheet",
    })
  })

  it("cannot read the other Google formats", () => {
    expect(readMethodOf("application/vnd.google-apps.drawing")).toEqual({
      kind: "unsupported",
      reason: "Google Drive cannot read a drawing as text",
    })
    expect(readMethodOf("application/vnd.google-apps.form")).toEqual({
      kind: "unsupported",
      reason: "Google Drive cannot read a form as text",
    })
  })

  it("reads text files from their bytes", () => {
    expect(readMethodOf("text/plain")).toEqual({ kind: "media" })
    expect(readMethodOf("application/json")).toEqual({ kind: "media" })
  })

  it("sends other files to save_file", () => {
    expect(readMethodOf("application/pdf")).toEqual({
      kind: "unsupported",
      reason: "Google Drive cannot read application/pdf as text; save it with gdrive_save_file",
    })
    expect(readMethodOf("image/png")).toEqual({
      kind: "unsupported",
      reason: "Google Drive cannot read image/png as text; save it with gdrive_save_file",
    })
  })
})

describe("conversionTypeOf", () => {
  it("makes a Google document of a markdown or Word file", () => {
    expect(conversionTypeOf("notes.md")).toBe("application/vnd.google-apps.document")
    expect(conversionTypeOf("report.docx")).toBe("application/vnd.google-apps.document")
  })

  it("makes a Google spreadsheet of a csv or Excel file", () => {
    expect(conversionTypeOf("rows.csv")).toBe("application/vnd.google-apps.spreadsheet")
    expect(conversionTypeOf("book.xlsx")).toBe("application/vnd.google-apps.spreadsheet")
  })

  it("makes Google slides of a PowerPoint file", () => {
    expect(conversionTypeOf("talk.pptx")).toBe("application/vnd.google-apps.presentation")
  })

  it("reads the extension whatever its letters' case", () => {
    expect(conversionTypeOf("NOTES.MD")).toBe("application/vnd.google-apps.document")
  })

  it("gives nothing for a file Google Drive does not convert", () => {
    expect(conversionTypeOf("notes.txt")).toBeUndefined()
    expect(conversionTypeOf("image.png")).toBeUndefined()
    expect(conversionTypeOf("noextension")).toBeUndefined()
  })
})
