import type { BotConnectorRun, BotConnectorToolDefinition } from "@1outres/dsh-bot-core"
import { mimeTypeOf, oneLine, sizeLabel, workspacePath, writeFileOf } from "@1outres/dsh-bot-mail"
import { accessOf, type OutlineAccess } from "../access"
import { attachmentIdOf } from "../model/attachment-id"
import type { OutlineAttachmentUpload } from "../outline/answers"
import type { UploadTarget } from "../outline/uploads"
import { tool } from "./kit"

export interface AttachmentOptions {
  readonly maxUploadBytes: number
  readonly maxDownloadBytes: number
}

function targetOf(upload: OutlineAttachmentUpload): UploadTarget {
  switch (upload.mode) {
    case "post":
      return { mode: "post", uploadUrl: upload.uploadUrl, form: upload.form }
    case "put":
      return { mode: "put", url: upload.url, headers: upload.headers }
  }
}

const linkText = (text: string) => text.replace(/[[\]\\]/g, (mark) => `\\${mark}`)

export function attachmentMarkdown(
  name: string,
  contentType: string,
  size: number,
  url: string,
): string {
  return contentType.startsWith("image/")
    ? `![${linkText(name)}](${url})`
    : `[${linkText(name)} ${size}](${url})`
}

export function attachmentTools(
  options: AttachmentOptions,
): BotConnectorToolDefinition<BotConnectorRun<OutlineAccess>>[] {
  return [
    tool({
      name: "upload_attachment",
      description: `Upload a file of your environment to Outline as an attachment and get the markdown that shows it (an image, or a file link). Put that markdown into a document with outline_create_draft, outline_update_draft or the other document tools. Outline keeps the file apart from documents: any member of the workspace who has its link can download it, also while no document shows it. The link holds a random id that appears only where you put the markdown, so upload only what the members of the workspace may see. With document_id, Outline checks that this account may change that document. Files up to ${options.maxUploadBytes} bytes.`,
      parameters: {
        path: {
          type: "string",
          required: true,
          description: "The file; relative paths start at your workspace.",
        },
        document_id: { type: "string", description: "The document the file is for." },
        name: {
          type: "string",
          description: "The file name Outline shows; default the file's own name.",
        },
        content_type: {
          type: "string",
          description: "The media type; default from the file name (image/png, application/pdf…).",
        },
      },
      permission: { bot: "allow", workspace: "ask" },
      preview: (args) => ({
        title: "Upload this file to Outline?",
        fields: [{ label: "File", value: args.path }],
      }),
      async execute(args, run) {
        const path = workspacePath(run.files, args.path)
        const fileName = path.slice(path.lastIndexOf("/") + 1)
        if (fileName === "") throw new Error(`${args.path} is not a file`)
        const name = args.name ?? fileName
        const contentType = args.content_type ?? mimeTypeOf(name)
        const data = await run.files.readFile(path, {
          maxBytes: options.maxUploadBytes,
          signal: run.signal,
        })
        const access = accessOf(run)
        const upload = await access.client.createAttachment(
          {
            name,
            size: data.byteLength,
            contentType,
            ...(args.document_id === undefined ? {} : { documentId: args.document_id }),
          },
          run.signal,
        )
        await access.uploads.send(targetOf(upload), { name, contentType, data }, run.signal)
        const markdown = attachmentMarkdown(
          name,
          contentType,
          data.byteLength,
          upload.attachment.url,
        )
        return {
          text: `Uploaded ${oneLine(name)} (${sizeLabel(data.byteLength)}) as the attachment ${upload.attachment.id}. Put this markdown into a document: ${markdown}`,
          data: {
            attachment: {
              id: upload.attachment.id,
              name,
              contentType,
              size: data.byteLength,
              url: upload.attachment.url,
              markdown,
            },
          },
        }
      },
    }),
    tool({
      name: "get_attachment",
      description: `Save an attachment of an Outline document as a file in your workspace (or at an absolute path in your environment) and get its path, size and type. Give the attachment's id, or the link in the document's text (/api/attachments.redirect?id=…). The connector's account downloads the file, and Outline lets any member of the workspace who has the link download it: it does not check who may read the document. Files up to ${options.maxDownloadBytes} bytes.`,
      parameters: {
        attachment: {
          type: "string",
          required: true,
          description:
            "The attachment's id, or its link /api/attachments.redirect?id=… from the document's text.",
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
        const fileName = path.slice(path.lastIndexOf("/") + 1)
        if (fileName === "") throw new Error(`${args.path} is not a file`)
        const access = accessOf(run)
        const location = await access.client.attachmentLocation(id, run.signal)
        const file = await access.downloads.fetch({
          location,
          maxBytes: options.maxDownloadBytes,
          signal: run.signal,
        })
        await writeFileOf(run.files, path, file.data)
        return {
          text: `Saved ${sizeLabel(file.data.byteLength)} (${oneLine(file.contentType)}) to ${path}.`,
          data: { path, bytes: file.data.byteLength, contentType: file.contentType },
        }
      },
    }),
  ]
}
