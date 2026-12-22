import { posix } from "node:path"
import type { Context } from "@deepseek-ai/cordis"
import type { ImageAttachmentRef, ImageMediaType } from "@deepseek-ai/dsh-attachment"
import { RemoteOperationError } from "@deepseek-ai/dsh-ssh/protocol"
import BotVmFileSystem from "../../../src/vm/plugins/fs"

export interface GuestFs {
  readonly files: Map<string, Uint8Array>
  readonly directories: Set<string>
  readonly requests: { readonly method: string; readonly params: unknown }[]
  readonly ssh: {
    request(
      method: string,
      params: unknown,
      schema?: unknown,
      signal?: AbortSignal,
    ): Promise<unknown>
  }
  file(path: string): Uint8Array | undefined
  has(path: string): boolean
  put(path: string, data: Uint8Array): void
  remove(path: string): void
  filePaths(): readonly string[]
  failWrite: Error | undefined
}

function parentsOf(path: string): string[] {
  const parents: string[] = []
  for (
    let current = posix.dirname(path);
    current !== "/" && current !== ".";
    current = posix.dirname(current)
  ) {
    parents.push(current)
  }
  parents.push("/")
  return parents
}

export function fakeGuestFs(initial: Readonly<Record<string, Uint8Array>> = {}): GuestFs {
  const files = new Map<string, Uint8Array>()
  const directories = new Set<string>(["/"])
  const requests: { readonly method: string; readonly params: unknown }[] = []
  const put = (path: string, data: Uint8Array) => {
    for (const parent of parentsOf(path)) directories.add(parent)
    files.set(path, data)
  }
  for (const [path, data] of Object.entries(initial)) put(path, data)

  const fs = {
    files,
    directories,
    requests,
    failWrite: undefined as Error | undefined,
    file: (path: string) => files.get(path),
    has: (path: string) => files.has(path),
    put,
    remove: (path: string) => {
      files.delete(path)
    },
    filePaths: () => [...files.keys()].sort(),
    ssh: {
      async request(method: string, params: unknown, _schema?: unknown, _signal?: AbortSignal) {
        requests.push({ method, params })
        const input = params as Record<string, unknown>
        switch (method) {
          case "fs.resolve": {
            const path = posix.normalize(String(input.path))
            return { targetKey: path, displayPath: path }
          }
          case "fs.stat": {
            const target = input.target as { targetKey: string }
            if (files.has(target.targetKey)) {
              return {
                version: "1",
                type: "file",
                size: files.get(target.targetKey)?.byteLength ?? 0,
              }
            }
            if (directories.has(target.targetKey)) return { version: "1", type: "directory" }
            return null
          }
          case "fs.list": {
            const target = input.target as { targetKey: string }
            if (!directories.has(target.targetKey)) {
              throw new RemoteOperationError(
                `cannot list "${target.targetKey}": not found`,
                "FS_NOT_FOUND",
              )
            }
            const prefix = target.targetKey === "/" ? "/" : `${target.targetKey}/`
            const names = new Set<string>()
            for (const path of [...files.keys(), ...directories]) {
              if (!path.startsWith(prefix) || path === target.targetKey) continue
              const rest = path.slice(prefix.length)
              const name = rest.split("/")[0]
              if (name !== undefined && name !== "") names.add(name)
            }
            return [...names].sort().map((name) => {
              const path = `${prefix}${name}`
              const isFile = files.has(path)
              return {
                name,
                type: isFile ? "file" : "directory",
                target: { targetKey: path, displayPath: path },
                ...(isFile ? { size: files.get(path)?.byteLength ?? 0 } : {}),
              }
            })
          }
          case "fs.writeBytes": {
            if (fs.failWrite !== undefined) throw fs.failWrite
            const target = input.target as { targetKey: string }
            const bytes = Buffer.from(String(input.data), "base64")
            const existed = files.has(target.targetKey)
            put(target.targetKey, new Uint8Array(bytes))
            return { operation: existed ? "update" : "create", version: "1" }
          }
          case "fs.delete": {
            const target = input.target as { targetKey: string }
            if (!files.has(target.targetKey)) {
              throw new RemoteOperationError(
                `cannot delete "${target.targetKey}": not found`,
                "FS_NOT_FOUND",
              )
            }
            files.delete(target.targetKey)
            return { before: null }
          }
          default:
            throw new Error(`unexpected SSH request ${method}`)
        }
      },
    },
  }
  return fs
}

export const PROGRAM_IMAGES_DIR = "/home/bot/.cache/dsh-bots/program-images"

export function imageRef(id: string, mediaType: ImageMediaType = "image/png"): ImageAttachmentRef {
  return {
    attachmentId: `sha256:${id}` as ImageAttachmentRef["attachmentId"],
    mediaType,
    bytes: 4,
    width: 1,
    height: 1,
  }
}

export function guestPathOf(ref: ImageAttachmentRef, directory = PROGRAM_IMAGES_DIR): string {
  const extension: Record<ImageMediaType, string> = {
    "image/png": ".png",
    "image/jpeg": ".jpg",
    "image/webp": ".webp",
    "image/gif": ".gif",
  }
  return `${directory}/${encodeURIComponent(String(ref.attachmentId))}${extension[ref.mediaType]}`
}

export interface FakeImage {
  readonly ref: ImageAttachmentRef
  readonly hostPath: string
  readonly data: Uint8Array
}

export function fakeAttachments(images: readonly FakeImage[]) {
  const byId = new Map(images.map((image) => [String(image.ref.attachmentId), image]))
  const reads: string[] = []
  return {
    reads,
    imageHostPath(ref: ImageAttachmentRef): string | undefined {
      return byId.get(String(ref.attachmentId))?.hostPath
    },
    async readImage(ref: ImageAttachmentRef) {
      const found = byId.get(String(ref.attachmentId))
      if (found === undefined) throw new Error(`missing fake image ${String(ref.attachmentId)}`)
      reads.push(String(ref.attachmentId))
      return { ref, data: found.data }
    },
  }
}

export function mountBotVmFileSystem(ctx: Context, guest: GuestFs): BotVmFileSystem {
  ctx.provide("ssh", guest.ssh)
  ctx.provide("sandboxPolicy", {
    defaultMode: "danger-full-access",
    resolve: () => ({ mode: "danger-full-access", workspaceRoot: "/home/bot/workspace" }),
  })
  return new BotVmFileSystem(ctx)
}
