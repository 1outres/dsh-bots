import type { Context } from "@deepseek-ai/cordis"
import type { AttachmentStore, ImageAttachmentRef } from "@deepseek-ai/dsh-attachment"
import type { FileSystem } from "@deepseek-ai/dsh-fs"
import type { ContentBlock, ImageBlock } from "@deepseek-ai/dsh-llm"
import type { PostToolDecision, ToolExecution, ToolExecutionResult } from "@deepseek-ai/dsh-tools"
import z from "@deepseek-ai/schemastery"
import {
  createProgramImageCopies,
  DEFAULT_PROGRAM_IMAGES_DIR,
  type ProgramImageCopies,
} from "../host/program-images"
import BotVmFileSystem from "./fs"

export interface Config {
  directory: string
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function isNotFound(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { code?: unknown }).code === "FS_NOT_FOUND"
  )
}

function isImageBlock(block: ContentBlock): block is ImageBlock {
  return block.type === "image"
}

function vmFileSystemOf(fs: FileSystem): BotVmFileSystem {
  if (!(fs instanceof BotVmFileSystem)) {
    throw new Error(
      "the program images row needs the bot's VM file system (env-fs); it got another fs provider",
    )
  }
  return fs
}

export default class BotVmProgramImages {
  static inject = ["fs", "attachments"]
  static Config: z<Config> = z.object({
    directory: z
      .string()
      .default(DEFAULT_PROGRAM_IMAGES_DIR)
      .description("Guest directory where images for run_code programs are copied."),
  }) as z<Config>

  private readonly images: ProgramImageCopies
  private readonly fs: BotVmFileSystem
  private readonly attachments: AttachmentStore
  private readonly locks = new Map<string, Promise<void>>()
  private clearing: Promise<void> | undefined

  constructor(
    private readonly ctx: Context,
    config: Config,
  ) {
    const fs = vmFileSystemOf(ctx.fs)
    const attachments: AttachmentStore = ctx.attachments
    const images = createProgramImageCopies(config.directory)
    this.fs = fs
    this.attachments = attachments
    this.images = images
    fs.setProgramImages(images)
    ctx.effect(
      () => () => {
        fs.setProgramImages(undefined)
        images.forget()
      },
      "bot-vm: program images",
    )
    ctx.on(
      "tools/post-execute",
      async (exec, result, next) => {
        const decision = await next()
        await this.imageResultCopied(exec, result, decision)
        return decision
      },
      { prepend: true },
    )
    ctx.on("tools/result", (exec) => {
      if (exec.parent !== undefined) return
      const paths = this.images.release(exec.token)
      if (paths.length > 0) this.removeLater(paths)
    })
  }

  private async imageResultCopied(
    exec: ToolExecution,
    result: ToolExecutionResult,
    decision: PostToolDecision,
  ): Promise<void> {
    const run = exec.parent?.token
    if (run === undefined || result.isError || decision.kind !== "accept") return
    const content = decision.content ?? result.content
    const images = content.filter(isImageBlock)
    for (const image of images) await this.copyImage(run, image.attachment, exec.signal)
  }

  private async copyImage(
    run: symbol,
    ref: ImageAttachmentRef,
    signal: AbortSignal,
  ): Promise<void> {
    const hostPath = this.attachments.imageHostPath(ref)
    if (hostPath === undefined) {
      throw new Error(`image storage exposes no host path for "${String(ref.attachmentId)}"`)
    }
    const guestPath = this.images.guestPathOf({
      attachmentId: String(ref.attachmentId),
      mediaType: ref.mediaType,
    })
    await this.withLock(hostPath, async () => {
      const copied = this.images.lookup(hostPath)
      if (copied !== undefined) {
        if (copied !== guestPath) {
          throw new Error(
            `image "${String(ref.attachmentId)}" was already copied to "${copied}", not "${guestPath}"`,
          )
        }
        this.images.acquire(run, hostPath, guestPath)
        return
      }
      try {
        const stored = await this.attachments.readImage(ref, signal)
        await this.clearOnce()
        const target = await this.fs.resolve(guestPath, { signal })
        await this.fs.writeBytes(target, stored.data, undefined, signal)
      } catch (error) {
        throw new Error(
          `could not copy image "${String(ref.attachmentId)}" into the bot VM: ${errorText(error)}`,
          { cause: error },
        )
      }
      this.images.acquire(run, hostPath, guestPath)
    })
  }

  private clearOnce(): Promise<void> {
    this.clearing ??= this.clearDirectory()
    return this.clearing
  }

  private async clearDirectory(): Promise<void> {
    const target = await this.fs.resolve(this.images.directory)
    const info = await this.fs.stat(target)
    if (info === undefined) return
    if (info.type !== "directory") {
      throw new Error(`program images directory "${this.images.directory}" is not a directory`)
    }
    for (const entry of await this.fs.listDir(target)) {
      if (entry.type !== "file") {
        throw new Error(
          `program images directory "${this.images.directory}" contains "${entry.name}", which is not a file`,
        )
      }
      await this.fs.deleteFile(entry.target)
    }
  }

  private async withLock<T>(key: string, task: () => Promise<T>): Promise<T> {
    const previous = this.locks.get(key) ?? Promise.resolve()
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const tail = previous.then(() => gate)
    this.locks.set(key, tail)
    await previous
    try {
      return await task()
    } finally {
      release()
      if (this.locks.get(key) === tail) this.locks.delete(key)
    }
  }

  private removeLater(paths: readonly string[]): void {
    void this.removePaths(paths).catch((error: unknown) => {
      this.ctx.logger.warn(`bot-vm: could not delete program images: ${errorText(error)}`)
    })
  }

  private async removePaths(paths: readonly string[]): Promise<void> {
    for (const path of paths) {
      const target = await this.fs.resolve(path)
      try {
        await this.fs.deleteFile(target)
      } catch (error) {
        if (!isNotFound(error)) throw error
      }
    }
  }
}
