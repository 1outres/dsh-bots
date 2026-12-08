export const DRIVE_KINDS = [
  "document",
  "spreadsheet",
  "presentation",
  "folder",
  "google",
  "pdf",
  "file",
] as const

export type DriveKind = (typeof DRIVE_KINDS)[number]

export const SEARCH_KINDS = [
  "document",
  "spreadsheet",
  "presentation",
  "pdf",
  "folder",
  "file",
] as const

export type DriveSearchKind = (typeof SEARCH_KINDS)[number]

export const GOOGLE_FORMAT_PREFIX = "application/vnd.google-apps."

export const DOCUMENT_MIME = "application/vnd.google-apps.document"
export const SPREADSHEET_MIME = "application/vnd.google-apps.spreadsheet"
export const PRESENTATION_MIME = "application/vnd.google-apps.presentation"
export const FOLDER_MIME = "application/vnd.google-apps.folder"

const GOOGLE_NAMES: Readonly<Record<string, string>> = {
  drawing: "a drawing",
  form: "a form",
  jam: "a jam file",
  map: "a map",
  script: "a script",
  shortcut: "a shortcut",
  site: "a site",
  fusiontable: "a fusion table",
}

export const KIND_NAMES: Readonly<Record<DriveKind, string>> = {
  document: "document",
  spreadsheet: "spreadsheet",
  presentation: "presentation",
  folder: "folder",
  google: "Google file",
  pdf: "pdf",
  file: "file",
}

export function isGoogleFormat(mimeType: string): boolean {
  return mimeType.startsWith(GOOGLE_FORMAT_PREFIX) && mimeType.length > GOOGLE_FORMAT_PREFIX.length
}

export function googleNameOf(mimeType: string): string {
  const name = mimeType.slice(GOOGLE_FORMAT_PREFIX.length)
  return GOOGLE_NAMES[name] ?? `Google ${name} file`
}

export function kindOf(mimeType: string): DriveKind {
  switch (mimeType) {
    case DOCUMENT_MIME:
      return "document"
    case SPREADSHEET_MIME:
      return "spreadsheet"
    case PRESENTATION_MIME:
      return "presentation"
    case FOLDER_MIME:
      return "folder"
    case "application/pdf":
      return "pdf"
  }
  return isGoogleFormat(mimeType) ? "google" : "file"
}

export interface DriveExportOption {
  readonly extension: string
  readonly mediaType: string
}

const DOCUMENT_EXPORTS: readonly DriveExportOption[] = [
  { extension: "pdf", mediaType: "application/pdf" },
  {
    extension: "docx",
    mediaType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  },
  { extension: "md", mediaType: "text/markdown" },
  { extension: "txt", mediaType: "text/plain" },
  { extension: "odt", mediaType: "application/vnd.oasis.opendocument.text" },
  { extension: "html", mediaType: "text/html" },
]

const SPREADSHEET_EXPORTS: readonly DriveExportOption[] = [
  {
    extension: "xlsx",
    mediaType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  },
  { extension: "pdf", mediaType: "application/pdf" },
  { extension: "csv", mediaType: "text/csv" },
  { extension: "ods", mediaType: "application/vnd.oasis.opendocument.spreadsheet" },
]

const PRESENTATION_EXPORTS: readonly DriveExportOption[] = [
  {
    extension: "pptx",
    mediaType: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  },
  { extension: "pdf", mediaType: "application/pdf" },
  { extension: "txt", mediaType: "text/plain" },
  { extension: "odp", mediaType: "application/vnd.oasis.opendocument.presentation" },
]

const EXPORTS: Readonly<Record<string, readonly DriveExportOption[]>> = {
  [DOCUMENT_MIME]: DOCUMENT_EXPORTS,
  [SPREADSHEET_MIME]: SPREADSHEET_EXPORTS,
  [PRESENTATION_MIME]: PRESENTATION_EXPORTS,
}

const KIND_OF_EXPORT: Readonly<Record<string, string>> = {
  [DOCUMENT_MIME]: "a document",
  [SPREADSHEET_MIME]: "a spreadsheet",
  [PRESENTATION_MIME]: "a presentation",
}

export function exportOptionsOf(mimeType: string): readonly DriveExportOption[] | undefined {
  const options = EXPORTS[mimeType]
  return options === undefined ? undefined : [...options]
}

export function extensionListOf(options: readonly DriveExportOption[]): string {
  const extensions = options.map((option) => option.extension)
  if (extensions.length === 1) return extensions[0]
  return `${extensions.slice(0, -1).join(", ")} or ${extensions.at(-1)}`
}

export function exportMediaType(mimeType: string, extension: string): string {
  const options = exportOptionsOf(mimeType)
  if (options === undefined) {
    if (kindOf(mimeType) === "folder") throw new Error("Google Drive does not export a folder")
    if (isGoogleFormat(mimeType)) {
      throw new Error(`Google Drive does not export ${googleNameOf(mimeType)}`)
    }
    throw new Error("only Google formats are exported in other formats")
  }
  const option = options.find((entry) => entry.extension === extension)
  if (option === undefined) {
    throw new Error(
      `${KIND_OF_EXPORT[mimeType]} is exported as ${extensionListOf(options)}, not as ${extension}`,
    )
  }
  return option.mediaType
}

const TEXT_APPLICATION_TYPES: readonly string[] = [
  "application/json",
  "application/ld+json",
  "application/xml",
  "application/xhtml+xml",
  "application/x-yaml",
  "application/yaml",
  "application/javascript",
  "application/x-javascript",
  "application/x-ndjson",
  "application/sql",
  "application/toml",
  "application/x-sh",
  "application/x-httpd-php",
]

export function textMediaType(mimeType: string): boolean {
  const base = mimeType.split(";")[0].trim().toLowerCase()
  return base.startsWith("text/") || TEXT_APPLICATION_TYPES.includes(base)
}

export type DriveReadMethod =
  | { readonly kind: "export"; readonly mediaType: string }
  | { readonly kind: "media" }
  | { readonly kind: "spreadsheet" }
  | { readonly kind: "unsupported"; readonly reason: string }

export function readMethodOf(mimeType: string): DriveReadMethod {
  switch (kindOf(mimeType)) {
    case "document":
      return { kind: "export", mediaType: "text/markdown" }
    case "presentation":
      return { kind: "export", mediaType: "text/plain" }
    case "spreadsheet":
      return { kind: "spreadsheet" }
    case "google":
      return {
        kind: "unsupported",
        reason: `Google Drive cannot read ${googleNameOf(mimeType)} as text`,
      }
    case "folder":
      return { kind: "unsupported", reason: "Google Drive cannot read a folder as text" }
    case "pdf":
    case "file":
      return textMediaType(mimeType)
        ? { kind: "media" }
        : {
            kind: "unsupported",
            reason: `Google Drive cannot read ${mimeType} as text; save it with gdrive_save_file`,
          }
  }
}

const CONVERSIONS: Readonly<Record<string, string>> = {
  md: DOCUMENT_MIME,
  docx: DOCUMENT_MIME,
  csv: SPREADSHEET_MIME,
  xlsx: SPREADSHEET_MIME,
  pptx: PRESENTATION_MIME,
}

export function conversionTypeOf(fileName: string): string | undefined {
  const extension = /\.([A-Za-z0-9]+)$/.exec(fileName)?.[1]?.toLowerCase()
  return extension === undefined ? undefined : CONVERSIONS[extension]
}
