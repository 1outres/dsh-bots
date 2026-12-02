import { type AttachmentLimits, type ImageLimits, planAttachments } from "../channels/inbound"
import type { EnvironmentFileSystem } from "../files"
import { readWorkspaceFile } from "../workspace-file"
import type { OperatorAttachment } from "./contract"

export interface AttachmentReaderDeps {
  environmentOf(
    botId: string,
  ): { readonly fs: EnvironmentFileSystem; readonly workspace: string } | undefined
  imageLimits(): ImageLimits | undefined
  readonly limits: AttachmentLimits
  signal(): AbortSignal
}

export interface AttachmentReader {
  read(botId: string, paths: readonly string[]): Promise<readonly OperatorAttachment[]>
}

const IMAGE_TYPES: ReadonlyMap<string, string> = new Map([
  ["png", "image/png"],
  ["jpg", "image/jpeg"],
  ["jpeg", "image/jpeg"],
  ["gif", "image/gif"],
  ["webp", "image/webp"],
])

const imageTypeOf = (name: string): string | undefined => {
  const dot = name.lastIndexOf(".")
  return dot === -1 ? undefined : IMAGE_TYPES.get(name.slice(dot + 1).toLowerCase())
}

const quote = (value: string) => JSON.stringify(value)
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

export class AttachmentError extends Error {
  constructor(message: string) {
    super(`attachments: ${message}`)
    this.name = "AttachmentError"
  }
}

export function createAttachmentReader(deps: AttachmentReaderDeps): AttachmentReader {
  return {
    async read(botId, paths) {
      if (paths.length === 0) return []
      const environment = deps.environmentOf(botId)
      if (environment === undefined) {
        throw new AttachmentError("the bot's environment is not available, so no file can be sent")
      }
      const signal = deps.signal()
      const read: { name: string; mediaType?: string; data: Uint8Array }[] = []
      for (const path of paths) {
        try {
          const file = await readWorkspaceFile(
            environment.fs,
            environment.workspace,
            path,
            deps.limits.maxFileBytes,
            signal,
          )
          const mediaType = imageTypeOf(file.name)
          read.push({
            name: file.name,
            ...(mediaType === undefined ? {} : { mediaType }),
            data: file.data,
          })
        } catch (error) {
          signal.throwIfAborted()
          throw new AttachmentError(`${quote(path)}: ${messageOf(error)}`)
        }
      }
      const plan = planAttachments(
        deps,
        { maxCount: deps.limits.maxCount, maxBytes: deps.limits.maxFileBytes },
        read.map((file) => ({ ...file, bytes: file.data.byteLength })),
      )
      if (!plan.ok) throw new AttachmentError(plan.failure.message)
      return plan.planned.map(
        ({ attachment, image }): OperatorAttachment =>
          image === undefined
            ? { kind: "file", name: attachment.name, data: attachment.data }
            : { kind: "image", name: attachment.name, mediaType: image, data: attachment.data },
      )
    },
  }
}
