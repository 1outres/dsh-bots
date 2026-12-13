import type { drive_v3 } from "@googleapis/drive"
import type { BotConnectorToolDefinition } from "@loutres/dsh-bot-core"
import { json, mimeTypeOf, oneLine, sizeLabel, workspacePath } from "../../../../mail/index"
import type { Google } from "../../google"
import { type DriveAccess, driveCalls } from "../access"
import { DRIVE_FILE_FIELDS, factsOf } from "../facts"
import { moveFile } from "../files"
import { conversionTypeOf, DOCUMENT_MIME, FOLDER_MIME } from "../formats"
import { privateFolderOf, privateTargetOf } from "../guard"
import type { DriveLimits } from "../limits"
import { ROOT_ALIAS } from "../roots"
import { changeFile } from "./changes"
import { FILE_PARAMETER, FOLDER_PARAMETER, nameOf, tool } from "./kit"

const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024

export function writingTools(google: Google, limits: DriveLimits): BotConnectorToolDefinition[] {
  const as = driveCalls(google)
  const createFolder = (
    access: DriveAccess,
    name: string,
    parentId: string,
    signal: AbortSignal,
  ): Promise<drive_v3.Schema$File> =>
    access.drive.files
      .create(
        {
          supportsAllDrives: true,
          fields: DRIVE_FILE_FIELDS,
          requestBody: { name, mimeType: FOLDER_MIME, parents: [parentId] },
        },
        { signal },
      )
      .then((response) => response.data)
  return [
    tool({
      name: "create_folder",
      description:
        "Make an empty folder in My Drive and get its id. The parent folder must be one only this account can see; to put a folder in a shared folder, make it in My Drive and move it with gdrive_move_file.",
      parameters: {
        name: { type: "string", required: true, description: "The folder's name." },
        folder_id: FOLDER_PARAMETER,
      },
      permission: "allow",
      preview: (args) => ({
        title: "Make this folder?",
        fields: [
          { label: "Name", value: oneLine(args.name) },
          { label: "In", value: args.folder_id ?? ROOT_ALIAS },
        ],
      }),
      async execute(args, run) {
        const name = nameOf(args.name)
        const parent = await as(run, (access) =>
          privateFolderOf(access, args.folder_id ?? ROOT_ALIAS, run.signal),
        )
        const created = await as(run, (access) =>
          createFolder(access, name, parent.facts.id, run.signal),
        )
        const facts = factsOf(created, parent.rootId)
        return {
          text: `Made the folder ${facts.id} "${oneLine(facts.name)}" in ${parent.path}.`,
          data: { folder: json(facts) },
        }
      },
    }),
    tool({
      name: "create_document",
      description:
        "Make a new Google document from markdown, in a folder only this account can see, and get its id and link. Google keeps the text and marks the headings and the lists. Up to 5 MiB.",
      parameters: {
        name: { type: "string", required: true, description: "The document's name." },
        markdown: { type: "string", required: true, description: "The text, as markdown." },
        folder_id: FOLDER_PARAMETER,
      },
      permission: "allow",
      preview: (args) => ({
        title: "Make this Google document?",
        fields: [
          { label: "Name", value: oneLine(args.name) },
          { label: "In", value: args.folder_id ?? ROOT_ALIAS },
        ],
        body: args.markdown,
      }),
      async execute(args, run) {
        const name = nameOf(args.name)
        const data = new TextEncoder().encode(args.markdown)
        if (data.byteLength > MAX_DOCUMENT_BYTES) {
          throw new Error(`the markdown is larger than 5 MiB, so Google Drive was not asked`)
        }
        const parent = await as(run, (access) =>
          privateFolderOf(access, args.folder_id ?? ROOT_ALIAS, run.signal),
        )
        const created = await as(run, (access) =>
          access.transfer.create(
            {
              metadata: {
                name,
                mimeType: DOCUMENT_MIME,
                parents: [parent.facts.id],
              },
              media: { mediaType: "text/markdown", data },
              uploadType: "multipart",
            },
            { signal: run.signal },
          ),
        )
        const facts = factsOf(created, parent.rootId)
        return {
          text: `Made the Google document ${facts.id} "${oneLine(facts.name)}" in ${parent.path}${
            facts.webViewLink === undefined ? "" : `: ${facts.webViewLink}`
          }`,
          data: { file: json(facts) },
        }
      },
    }),
    tool({
      name: "upload_file",
      description: `Upload a file of this environment to a folder of Google Drive that only this account can see, and get its id and link. With convert, a .md or .docx file becomes a Google document, a .csv or .xlsx file a Google spreadsheet, and a .pptx file Google slides. Files up to ${limits.maxUploadBytes} bytes.`,
      parameters: {
        path: {
          type: "string",
          required: true,
          description: "The file; relative paths start at your workspace.",
        },
        name: {
          type: "string",
          description: "The name Google Drive shows; default the file's name.",
        },
        folder_id: FOLDER_PARAMETER,
        convert: {
          type: "boolean",
          description: "Turn the file into a Google document, spreadsheet or slides.",
        },
      },
      permission: { bot: "allow", workspace: "ask" },
      preview: (args) => ({
        title: "Upload this file to Google Drive?",
        fields: [
          { label: "File", value: args.path },
          { label: "In", value: args.folder_id ?? ROOT_ALIAS },
          ...(args.convert === true ? [{ label: "Convert", value: "to a Google format" }] : []),
        ],
      }),
      async execute(args, run) {
        const path = workspacePath(run.files, args.path)
        const fileName = path.slice(path.lastIndexOf("/") + 1)
        if (fileName === "") throw new Error(`${args.path} is not a file`)
        const name = args.name === undefined ? fileName : nameOf(args.name)
        const converted = args.convert === true ? conversionTypeOf(name) : undefined
        if (args.convert === true && converted === undefined) {
          throw new Error(
            `Google Drive does not convert ${fileName}; upload it without convert, or turn a .md, .docx, .csv, .xlsx or .pptx file into a Google format`,
          )
        }
        const parent = await as(run, (access) =>
          privateFolderOf(access, args.folder_id ?? ROOT_ALIAS, run.signal),
        )
        const data = await run.files.readFile(path, {
          maxBytes: limits.maxUploadBytes,
          signal: run.signal,
        })
        const created = await as(run, (access) =>
          access.transfer.create(
            {
              metadata: {
                name,
                parents: [parent.facts.id],
                ...(converted === undefined ? {} : { mimeType: converted }),
              },
              media: { mediaType: mimeTypeOf(name), data },
              uploadType: "resumable",
            },
            { signal: run.signal },
          ),
        )
        const facts = factsOf(created, parent.rootId)
        return {
          text: `Uploaded ${oneLine(name)} (${sizeLabel(data.byteLength)}) as ${facts.id} "${oneLine(
            facts.name,
          )}" in ${parent.path}${facts.webViewLink === undefined ? "" : `: ${facts.webViewLink}`}`,
          data: { file: json(facts) },
        }
      },
    }),
    tool({
      name: "copy_file",
      description:
        "Copy a file into a folder only this account can see and get the copy's id and link. The copy is a new file of this account; the original is not changed.",
      parameters: {
        file_id: FILE_PARAMETER,
        folder_id: FOLDER_PARAMETER,
        name: { type: "string", description: "The copy's name; default the original's name." },
      },
      permission: "allow",
      preview: (args) => ({
        title: "Copy this file?",
        fields: [
          { label: "File", value: args.file_id },
          { label: "Into", value: args.folder_id ?? ROOT_ALIAS },
        ],
      }),
      async execute(args, run) {
        const name = args.name === undefined ? undefined : nameOf(args.name)
        const parent = await as(run, (access) =>
          privateFolderOf(access, args.folder_id ?? ROOT_ALIAS, run.signal),
        )
        const copied = await as(run, (access) =>
          access.drive.files
            .copy(
              {
                fileId: args.file_id,
                supportsAllDrives: true,
                fields: DRIVE_FILE_FIELDS,
                requestBody: {
                  parents: [parent.facts.id],
                  ...(name === undefined ? {} : { name }),
                },
              },
              { signal: run.signal },
            )
            .then((response) => response.data),
        )
        const facts = factsOf(copied, parent.rootId)
        return {
          text: `Copied it as ${facts.id} "${oneLine(facts.name)}" in ${parent.path}${
            facts.webViewLink === undefined ? "" : `: ${facts.webViewLink}`
          }`,
          data: { file: json(facts) },
        }
      },
    }),
    tool({
      name: "update_private_file",
      description:
        "Change a file only this account can see: replace its content with a file of this environment, change its name, or both. Google documents, spreadsheets and slides keep their content: only their name can change here. Other files up to the upload size can be replaced.",
      parameters: {
        file_id: FILE_PARAMETER,
        path: {
          type: "string",
          description: "A file of this environment whose content replaces the file's content.",
        },
        name: { type: "string", description: "A new name." },
      },
      permission: "allow",
      preview: (args) => ({
        title: "Change this private file?",
        fields: [
          { label: "File", value: args.file_id },
          ...(args.name === undefined ? [] : [{ label: "New name", value: oneLine(args.name) }]),
          ...(args.path === undefined ? [] : [{ label: "New content from", value: args.path }]),
        ],
      }),
      async execute(args, run) {
        const target = await as(run, (access) =>
          privateTargetOf(access, args.file_id, "gdrive_update_file", run.signal),
        )
        const updated = await as(run, (access) => changeFile(access, run, target, args, limits))
        const facts = factsOf(updated, target.rootId)
        return {
          text: `Changed the file ${facts.id} "${oneLine(facts.name)}" (now version ${facts.version}).`,
          data: { file: json(facts) },
        }
      },
    }),
    tool({
      name: "move_private_file",
      description:
        "Move a file only this account can see into a folder only this account can see. A file that is already in that folder is left as it is.",
      parameters: {
        file_id: FILE_PARAMETER,
        folder_id: {
          ...FOLDER_PARAMETER,
          required: true,
          description: "The folder to move it to.",
        },
      },
      permission: "allow",
      preview: (args) => ({
        title: "Move this private file?",
        fields: [
          { label: "File", value: args.file_id },
          { label: "Into", value: args.folder_id },
        ],
      }),
      async execute(args, run) {
        const target = await as(run, (access) =>
          privateTargetOf(access, args.file_id, "gdrive_move_file", run.signal),
        )
        const folder = await as(run, (access) =>
          privateFolderOf(access, args.folder_id, run.signal),
        )
        const moved = await as(run, (access) => moveFile(access, target, folder, run.signal))
        const facts = factsOf(moved, target.rootId)
        return {
          text: `Moved "${oneLine(facts.name)}" (${facts.id}) into ${folder.path}.`,
          data: { file: json(facts) },
        }
      },
    }),
  ]
}
