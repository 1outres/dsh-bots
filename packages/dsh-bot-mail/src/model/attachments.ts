import { createHash } from "node:crypto"
import type { BotConnectorFiles } from "@1outres/dsh-bot-core"
import type { MimeAttachment } from "../mime/build"
import type { AttachmentFact } from "./outgoing"

export const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024

const TYPES: Readonly<Record<string, string>> = {
  pdf: "application/pdf",
  txt: "text/plain",
  md: "text/markdown",
  csv: "text/csv",
  json: "application/json",
  html: "text/html",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  zip: "application/zip",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
}

export function mimeTypeOf(filename: string): string {
  const extension = /\.([A-Za-z0-9]+)$/.exec(filename)?.[1]?.toLowerCase()
  return (extension === undefined ? undefined : TYPES[extension]) ?? "application/octet-stream"
}

export const sha256Of = (data: Uint8Array) => createHash("sha256").update(data).digest("hex")

export interface LoadedAttachment {
  readonly fact: AttachmentFact
  readonly data: Uint8Array
}

export function withinAttachmentLimit(attachments: readonly { readonly size: number }[]): void {
  const total = attachments.reduce((sum, item) => sum + item.size, 0)
  if (total > MAX_ATTACHMENT_BYTES) {
    throw new Error(
      `the attachments are larger than ${MAX_ATTACHMENT_BYTES / 1024 / 1024} MiB together`,
    )
  }
}

export function workspacePath(files: BotConnectorFiles, path: string): string {
  return path.startsWith("/") ? path : `${files.workspace}/${path}`
}

export async function writeFileOf(
  files: BotConnectorFiles,
  path: string,
  data: Uint8Array,
): Promise<void> {
  if (files.writeFile === undefined) throw new Error("this session cannot save files")
  await files.writeFile(path, data)
}

export async function readFiles(
  files: BotConnectorFiles,
  paths: readonly string[],
): Promise<LoadedAttachment[]> {
  const loaded: LoadedAttachment[] = []
  for (const path of paths) {
    const absolute = workspacePath(files, path)
    const data = await files.readFile(absolute, { maxBytes: MAX_ATTACHMENT_BYTES })
    const filename = absolute.slice(absolute.lastIndexOf("/") + 1)
    if (filename === "") throw new Error(`${path} is not a file`)
    loaded.push({
      fact: {
        source: { kind: "file", path: absolute },
        filename,
        mimeType: mimeTypeOf(filename),
        size: data.byteLength,
        sha256: sha256Of(data),
      },
      data,
    })
    withinAttachmentLimit(loaded.map((item) => item.fact))
  }
  return loaded
}

export const factsOf = (loaded: readonly LoadedAttachment[]) => loaded.map((item) => item.fact)

export async function loadApproved(
  facts: readonly AttachmentFact[],
  read: (fact: AttachmentFact) => Promise<Uint8Array>,
): Promise<MimeAttachment[]> {
  const loaded: MimeAttachment[] = []
  for (const fact of facts) {
    const data = await read(fact)
    if (sha256Of(data) !== fact.sha256) {
      throw new Error(
        `${fact.filename} changed since it was shown for approval, so nothing was sent`,
      )
    }
    loaded.push({ filename: fact.filename, mimeType: fact.mimeType, data })
  }
  return loaded
}
