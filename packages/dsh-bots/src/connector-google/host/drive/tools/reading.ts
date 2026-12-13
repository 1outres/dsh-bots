import type { BotConnectorToolDefinition } from "@loutres/dsh-bot-core"
import { bounded, json, oneLine, untrusted } from "../../../../mail/index"
import type { Google } from "../../google"
import { driveCalls } from "../access"
import { entryLine, entryOf, factsLines, permissionLine, requiredText } from "../facts"
import { findFiles } from "../files"
import { readMethodOf, SEARCH_KINDS } from "../formats"
import { targetOf } from "../guard"
import type { DriveLimits } from "../limits"
import { folderQuery, searchQuery } from "../query"
import { ROOT_ALIAS } from "../roots"
import {
  FILE_PARAMETER,
  FOLDER_PARAMETER,
  LIMIT_PARAMETER,
  limitOf,
  PAGE_TOKEN_PARAMETER,
  pageText,
  requireWithinSize,
  tool,
  UNTRUSTED,
} from "./kit"

const DEFAULT_PAGE = 20
const DEFAULT_MAX_CHARS = 20_000
const MAX_CHARS = 100_000

interface SheetValues {
  readonly range: string
  readonly rows: readonly (readonly string[])[]
}

interface SheetReading {
  readonly name: string
  readonly titles: readonly string[]
  readonly values?: SheetValues
}

function csvOf(rows: readonly (readonly string[])[]): string {
  return rows
    .map((row) =>
      row.map((cell) => (/[",\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell)).join(","),
    )
    .join("\n")
}

export function readingTools(google: Google, limits: DriveLimits): BotConnectorToolDefinition[] {
  const as = driveCalls(google)
  return [
    tool({
      name: "search",
      description: `Search My Drive, the files shared with this account and the shared drives it can see. Each line has the file's id, name, kind, time of the last change, owner, and whether only this account can see it (private) or other people too (shared). ${UNTRUSTED}`,
      parameters: {
        text: { type: "string", description: "Words inside the file's content." },
        name: { type: "string", description: "Part of the file's name." },
        kind: {
          type: "string",
          enum: [...SEARCH_KINDS],
          description: "The kind of file to look for.",
        },
        folder_id: { type: "string", description: "Only files inside this folder." },
        modified_after: {
          type: "string",
          description: "Only files changed after this date (2026-01-02) or time (ISO 8601).",
        },
        owned_by_me: { type: "boolean", description: "Only files this account owns." },
        query: {
          type: "string",
          description:
            'A Drive search condition, joined with the others by and, such as "starred = true" or "name = \'Plan\'".',
        },
        corpora: {
          type: "string",
          enum: ["user", "allDrives"],
          description:
            "user: only My Drive. allDrives (default): My Drive, the files shared with the account and the shared drives.",
        },
        limit: LIMIT_PARAMETER,
        page_token: PAGE_TOKEN_PARAMETER,
        trashed: {
          type: "boolean",
          description: "Look in the trash instead of the files that are not in it.",
        },
      },
      permission: "allow",
      readOnly: true,
      preview: () => ({ title: "Search Google Drive?", fields: [] }),
      async execute(args, run) {
        const query = searchQuery(args)
        const page = await as(run, (access) =>
          findFiles(
            access,
            {
              query,
              pageSize: limitOf(args.limit, DEFAULT_PAGE),
              corpora: args.corpora ?? "allDrives",
              orderBy: "modifiedTime desc",
              ...(args.page_token === undefined ? {} : { pageToken: args.page_token }),
            },
            run.signal,
          ),
        )
        const entries = page.files.map((file) => entryOf(file))
        return {
          text: pageText(entries.map(entryLine), page.nextPageToken, "No files match."),
          data: { files: json(entries) },
        }
      },
    }),
    tool({
      name: "list_folder",
      description: `List the files and folders inside one folder (default the top of My Drive), in folder and name order. Each line has the id, name, kind, time of the last change, owner and whether only this account can see it (private) or other people too (shared). The folder can be one of a shared drive. ${UNTRUSTED}`,
      parameters: {
        folder_id: FOLDER_PARAMETER,
        limit: LIMIT_PARAMETER,
        page_token: PAGE_TOKEN_PARAMETER,
      },
      permission: "allow",
      readOnly: true,
      preview: () => ({ title: "List this Google Drive folder?", fields: [] }),
      async execute(args, run) {
        const folderId = args.folder_id ?? ROOT_ALIAS
        const page = await as(run, (access) =>
          findFiles(
            access,
            {
              query: folderQuery(folderId),
              pageSize: limitOf(args.limit, DEFAULT_PAGE),
              corpora: "allDrives",
              orderBy: "folder,name",
              ...(args.page_token === undefined ? {} : { pageToken: args.page_token }),
            },
            run.signal,
          ),
        )
        const entries = page.files.map((file) => entryOf(file))
        return {
          text: pageText(entries.map(entryLine), page.nextPageToken, "This folder is empty."),
          data: { files: json(entries) },
        }
      },
    }),
    tool({
      name: "get_file",
      description: `Show one file: its id, name, type, size, times, owner, who changed it last, where it is, who can see it, what this account may do with it, its version, its link and who it is shared with. ${UNTRUSTED}`,
      parameters: { file_id: FILE_PARAMETER },
      permission: "allow",
      readOnly: true,
      preview: () => ({ title: "Show this Google Drive file?", fields: [] }),
      async execute(args, run) {
        const target = await as(run, (access) => targetOf(access, args.file_id, run.signal, true))
        const permissions = target.facts.permissions ?? []
        const lines = [
          ...factsLines(target),
          ...(permissions.length === 0
            ? ["- Shared with: nobody"]
            : ["- Shared with:", ...permissions.map(permissionLine)]),
        ]
        return {
          text: lines.join("\n"),
          data: {
            file: json(target.facts),
            ...(permissions.length === 0 ? {} : { permissions: json(permissions) }),
          },
        }
      },
    }),
    tool({
      name: "read_file",
      description: `Read a file as text. Google documents are read as markdown and Google slides as plain text; a Google spreadsheet is read with gdrive_read_spreadsheet. Plain text, JSON, XML and YAML files are read as they are. Other files (a PDF, an Office file, an image) are not read: save them with gdrive_save_file and open them with the tools of this environment. ${UNTRUSTED}`,
      parameters: {
        file_id: FILE_PARAMETER,
        offset: {
          type: "integer",
          description: "Start this many characters in; default 0.",
        },
        max_chars: {
          type: "integer",
          description: `How many characters to return, up to ${MAX_CHARS}; default ${DEFAULT_MAX_CHARS}.`,
        },
      },
      permission: "allow",
      readOnly: true,
      preview: () => ({ title: "Read this Google Drive file?", fields: [] }),
      async execute(args, run) {
        const target = await as(run, (access) => targetOf(access, args.file_id, run.signal))
        const name = oneLine(target.facts.name)
        const method = readMethodOf(target.facts.mimeType)
        if (method.kind === "spreadsheet") {
          throw new Error(`${name} is a Google spreadsheet; read it with gdrive_read_spreadsheet`)
        }
        if (method.kind === "unsupported") throw new Error(method.reason)
        requireWithinSize(target.facts.size, limits.maxDownloadBytes, name, "was not read")
        const mediaType = method.kind === "export" ? method.mediaType : target.facts.mimeType
        const bytes = await as(run, (access) =>
          method.kind === "export"
            ? access.transfer.exportFile(target.facts.id, method.mediaType, {
                maxBytes: limits.maxDownloadBytes,
                signal: run.signal,
              })
            : access.transfer.media(target.facts.id, {
                maxBytes: limits.maxDownloadBytes,
                signal: run.signal,
              }),
        )
        const text = new TextDecoder("utf-8").decode(bytes)
        const offset = bounded(args.offset, 0, Number.MAX_SAFE_INTEGER, 0, "offset")
        const maxChars = bounded(args.max_chars, 1, MAX_CHARS, DEFAULT_MAX_CHARS, "max_chars")
        const part = text.slice(offset, offset + maxChars)
        const end = offset + part.length
        const next = end < text.length ? end : undefined
        return {
          text: `${untrusted(`${name} (${mediaType})`, part)}\n${
            next === undefined ? "That is the whole file." : `More: read again with offset ${next}.`
          }`,
          data: json({
            name: target.facts.name,
            mediaType,
            characters: text.length,
            next_offset: next ?? null,
          }),
        }
      },
    }),
    tool({
      name: "read_spreadsheet",
      description: `Read a Google spreadsheet, read only: the list of its sheets, and the values of one sheet or range as CSV. It never changes the spreadsheet. ${UNTRUSTED}`,
      parameters: {
        spreadsheet_id: { ...FILE_PARAMETER, description: "The spreadsheet's file id." },
        sheet: { type: "string", description: "The sheet's name; default the first sheet." },
        range: {
          type: "string",
          description: "An A1 range inside the sheet, such as A1:D20; default the whole sheet.",
        },
      },
      permission: "allow",
      readOnly: true,
      preview: () => ({ title: "Read this Google spreadsheet?", fields: [] }),
      async execute(args, run) {
        const sheet = args.sheet
        const range = args.range
        const reading = await as(run, async (access): Promise<SheetReading> => {
          const file = (
            await access.drive.files.get(
              {
                fileId: args.spreadsheet_id,
                supportsAllDrives: true,
                fields: "id,name,mimeType",
              },
              { signal: run.signal },
            )
          ).data
          const name = requiredText(file.name, "name")
          if (readMethodOf(requiredText(file.mimeType, "type")).kind !== "spreadsheet") {
            throw new Error(`${oneLine(name)} is not a Google spreadsheet`)
          }
          const meta = (
            await access.sheets.spreadsheets.get(
              {
                spreadsheetId: args.spreadsheet_id,
                fields: "sheets.properties(title,index)",
              },
              { signal: run.signal },
            )
          ).data
          const titles = (meta.sheets ?? []).map((entry) =>
            requiredText(entry.properties?.title, "name of a sheet"),
          )
          if (sheet === undefined && range === undefined) return { name, titles }
          const selected =
            sheet === undefined
              ? (range as string)
              : `'${sheet.replace(/'/g, "''")}'${range === undefined ? "" : `!${range}`}`
          const values = (
            await access.sheets.spreadsheets.values.get(
              {
                spreadsheetId: args.spreadsheet_id,
                range: selected,
                valueRenderOption: "FORMATTED_VALUE",
              },
              { signal: run.signal },
            )
          ).data
          return {
            name,
            titles,
            values: {
              range: requiredText(values.range, "range of the values"),
              rows: (values.values ?? []).map((row) => row.map((cell) => String(cell ?? ""))),
            },
          }
        })
        const lines = [`Sheets: ${reading.titles.map(oneLine).join(", ") || "(none)"}`]
        if (reading.values !== undefined) {
          const csv = csvOf(reading.values.rows)
          lines.push(`Values of ${reading.values.range} (CSV):`, csv === "" ? "(empty)" : csv)
        }
        return {
          text: untrusted(`Google spreadsheet ${oneLine(reading.name)}`, lines.join("\n")),
          data: {
            sheets: json(reading.titles),
            ...(reading.values === undefined
              ? {}
              : { rows: json(reading.values.rows), range: reading.values.range }),
          },
        }
      },
    }),
    tool({
      name: "list_drives",
      description:
        "List the shared drives this account can see, with their ids. Use a shared drive's id as folder_id to look inside it.",
      parameters: {},
      permission: "allow",
      readOnly: true,
      preview: () => ({ title: "List the shared drives?", fields: [] }),
      async execute(_args, run) {
        const drives = await as(run, (access) =>
          access.drive.drives
            .list({ pageSize: 100, fields: "drives(id,name)" }, { signal: run.signal })
            .then((response) => response.data.drives ?? []),
        )
        const found = drives.map((drive) => ({
          id: requiredText(drive.id, "id of a shared drive"),
          name: requiredText(drive.name, "name of a shared drive"),
        }))
        return {
          text:
            found.length === 0
              ? "This account sees no shared drives."
              : found.map((drive) => `- ${drive.id}: ${oneLine(drive.name)}`).join("\n"),
          data: { drives: json(found) },
        }
      },
    }),
    tool({
      name: "list_permissions",
      description: `List who can see a file, with the id of each permission, its kind (user, group, domain, anyone), who it is for and its role. ${UNTRUSTED}`,
      parameters: { file_id: FILE_PARAMETER },
      permission: "allow",
      readOnly: true,
      preview: () => ({ title: "List who can see this file?", fields: [] }),
      async execute(args, run) {
        const target = await as(run, (access) => targetOf(access, args.file_id, run.signal, true))
        const permissions = target.facts.permissions ?? []
        return {
          text:
            permissions.length === 0
              ? `${oneLine(target.facts.name)} is shared with nobody.`
              : permissions.map(permissionLine).join("\n"),
          data: { permissions: json(permissions) },
        }
      },
    }),
  ]
}
