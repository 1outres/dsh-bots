import {
  DOCUMENT_MIME,
  type DriveSearchKind,
  FOLDER_MIME,
  PRESENTATION_MIME,
  SPREADSHEET_MIME,
} from "./formats"

export interface SearchQueryArguments {
  readonly text?: string
  readonly name?: string
  readonly kind?: DriveSearchKind
  readonly folder_id?: string
  readonly modified_after?: string
  readonly owned_by_me?: boolean
  readonly query?: string
  readonly trashed?: boolean
}

const OTHER_EDITOR_MIMES: readonly string[] = [DOCUMENT_MIME, SPREADSHEET_MIME, PRESENTATION_MIME]

function quoted(value: string): string {
  return `'${value.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`
}

function timeOf(value: string): string {
  const time = Date.parse(value)
  if (Number.isNaN(time)) {
    throw new Error("modified_after must be a date such as 2026-01-02 or an ISO 8601 time")
  }
  return new Date(time).toISOString()
}

function kindClauses(kind: DriveSearchKind): readonly string[] {
  switch (kind) {
    case "document":
      return [`mimeType = ${quoted(DOCUMENT_MIME)}`]
    case "spreadsheet":
      return [`mimeType = ${quoted(SPREADSHEET_MIME)}`]
    case "presentation":
      return [`mimeType = ${quoted(PRESENTATION_MIME)}`]
    case "pdf":
      return [`mimeType = ${quoted("application/pdf")}`]
    case "folder":
      return [`mimeType = ${quoted(FOLDER_MIME)}`]
    case "file":
      return [FOLDER_MIME, ...OTHER_EDITOR_MIMES].map(
        (mimeType) => `mimeType != ${quoted(mimeType)}`,
      )
  }
}

export function searchQuery(args: SearchQueryArguments): string {
  const clauses: string[] = []
  if (args.text !== undefined) clauses.push(`fullText contains ${quoted(args.text)}`)
  if (args.name !== undefined) clauses.push(`name contains ${quoted(args.name)}`)
  if (args.kind !== undefined) clauses.push(...kindClauses(args.kind))
  if (args.folder_id !== undefined) clauses.push(`${quoted(args.folder_id)} in parents`)
  if (args.modified_after !== undefined) {
    clauses.push(`modifiedTime > ${quoted(timeOf(args.modified_after))}`)
  }
  if (args.owned_by_me === true) clauses.push("'me' in owners")
  if (args.query !== undefined) clauses.push(args.query)
  clauses.push(`trashed = ${args.trashed === true ? "true" : "false"}`)
  return clauses.join(" and ")
}

export function folderQuery(folderId: string): string {
  return `${quoted(folderId)} in parents and trashed = false`
}
