import type { BotConnectorToolDefinition } from "@loutres/dsh-bot-core"
import { mimeTypeOf, oneLine, sizeLabel, workspacePath, writeFileOf } from "@loutres/dsh-bot-mail"
import { accessOf, type RedmineRun } from "../access"
import { attachmentIdOf } from "../model/attachment-id"
import { tool } from "./kit"

export interface AttachmentOptions {
  readonly maxUploadBytes: number
  readonly maxDownloadBytes: number
}

const fileNameOf = (path: string): string => path.slice(path.lastIndexOf("/") + 1)

export function attachmentTools(
  options: AttachmentOptions,
): BotConnectorToolDefinition<RedmineRun>[] {
  return [
    tool({
      name: "upload_file",
      description: `Upload a file of your environment to Redmine and get a token. Put the token into the attachments of redmine_create_issue, redmine_update_issue, redmine_add_note or redmine_write_wiki_page, with the file name. The token works for one day. Until the file is attached, only this account can see it. Files up to ${options.maxUploadBytes} bytes.`,
      parameters: {
        path: {
          type: "string",
          required: true,
          description: "The file; relative paths start at your workspace.",
        },
        name: {
          type: "string",
          description: "The file name Redmine shows; default the file's own name.",
        },
        content_type: {
          type: "string",
          description: "The media type; default from the file name (image/png, application/pdf…).",
        },
      },
      permission: { bot: "allow", workspace: "ask" },
      preview: (args) => {
        const name = args.name ?? fileNameOf(args.path)
        return {
          title: "Upload this file to Redmine?",
          fields: [
            { label: "File", value: args.path },
            { label: "Name", value: name },
            { label: "Type", value: args.content_type ?? mimeTypeOf(name) },
          ],
        }
      },
      async execute(args, run) {
        const path = workspacePath(run.files, args.path)
        const fileName = fileNameOf(path)
        if (fileName === "") throw new Error(`${args.path} is not a file`)
        const name = args.name ?? fileName
        const contentType = args.content_type ?? mimeTypeOf(name)
        const data = await run.files.readFile(path, {
          maxBytes: options.maxUploadBytes,
          signal: run.signal,
        })
        const upload = await accessOf(run).client.upload(name, contentType, data, run.signal)
        return {
          text: `Uploaded ${oneLine(name)} (${sizeLabel(data.byteLength)}, ${contentType}). Token ${upload.token}. The token works for one day.`,
          data: {
            token: upload.token,
            filename: name,
            contentType,
            size: data.byteLength,
          },
        }
      },
    }),
    tool({
      name: "get_attachment",
      description: `Save an attachment of Redmine as a file in your workspace (or at an absolute path in your environment) and get its path, size and type. Give the attachment's id, or a link like /attachments/<id> or /attachments/download/<id>/… from an issue or a wiki page. The file is not saved when it is larger than ${options.maxDownloadBytes} bytes.`,
      parameters: {
        attachment: {
          type: "string",
          required: true,
          description: "The attachment's id, or its /attachments/<id> or download link.",
        },
        path: {
          type: "string",
          required: true,
          description: "Where to save it; relative paths start at your workspace.",
        },
      },
      permission: "allow",
      files: "write",
      preview: (args) => ({
        title: "Save this attachment?",
        fields: [
          { label: "Attachment", value: args.attachment },
          { label: "Path", value: args.path },
        ],
      }),
      async execute(args, run) {
        const id = attachmentIdOf(args.attachment)
        const path = workspacePath(run.files, args.path)
        const fileName = fileNameOf(path)
        if (fileName === "") throw new Error(`${args.path} is not a file`)
        const client = accessOf(run).client
        const attachment = await client.attachment(id, run.signal)
        const name = oneLine(attachment.filename)
        if (attachment.filesize > options.maxDownloadBytes) {
          throw new Error(
            `${name} is ${attachment.filesize} bytes, larger than ${options.maxDownloadBytes} bytes; it was not saved.`,
          )
        }
        const file = await client.attachmentFile(id, options.maxDownloadBytes, run.signal)
        if (file.truncated) {
          throw new Error(
            `${name} is larger than ${options.maxDownloadBytes} bytes; it was not saved.`,
          )
        }
        await writeFileOf(run.files, path, file.body)
        const contentType = attachment.content_type ?? null
        return {
          text: `Saved ${sizeLabel(file.body.byteLength)} (${oneLine(contentType ?? "unknown type")}) to ${path}.`,
          data: { path, bytes: file.body.byteLength, contentType },
        }
      },
    }),
  ]
}
