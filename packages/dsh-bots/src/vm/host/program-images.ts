import { posix } from "node:path"
import { isCanonicalPath } from "./cloud-init"

export const DEFAULT_PROGRAM_IMAGES_DIR = "/home/bot/.cache/dsh-bots/program-images"

const EXTENSIONS: Readonly<Record<string, string>> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/webp": ".webp",
  "image/gif": ".gif",
}

export interface ProgramImageIdentity {
  readonly attachmentId: string
  readonly mediaType: string
}

export function guestPathOf(directory: string, identity: ProgramImageIdentity): string {
  if (identity.attachmentId === "") {
    throw new Error("program images: the image has no attachment id")
  }
  const extension = EXTENSIONS[identity.mediaType]
  if (extension === undefined) {
    throw new Error(`program images: unsupported image media type "${identity.mediaType}"`)
  }
  return posix.join(directory, `${encodeURIComponent(identity.attachmentId)}${extension}`)
}

export interface ProgramImageCopies {
  readonly directory: string
  guestPathOf(identity: ProgramImageIdentity): string
  lookup(hostPath: string): string | undefined
  acquire(run: symbol, hostPath: string, guestPath: string): void
  release(run: symbol): readonly string[]
  forget(): void
}

interface Copy {
  readonly guestPath: string
  readonly users: Set<symbol>
}

export function createProgramImageCopies(directory: string): ProgramImageCopies {
  if (!isCanonicalPath(directory)) {
    throw new Error(`program images: directory "${directory}" must be a canonical absolute path`)
  }
  const copies = new Map<string, Copy>()
  const byRun = new Map<symbol, Set<string>>()
  const associate = (run: symbol, hostPath: string): void => {
    const paths = byRun.get(run)
    if (paths === undefined) byRun.set(run, new Set([hostPath]))
    else paths.add(hostPath)
  }
  return {
    directory,
    guestPathOf: (identity) => guestPathOf(directory, identity),
    lookup: (hostPath) => copies.get(hostPath)?.guestPath,
    acquire(run, hostPath, guestPath) {
      const existing = copies.get(hostPath)
      if (existing === undefined) {
        copies.set(hostPath, { guestPath, users: new Set([run]) })
        associate(run, hostPath)
        return
      }
      if (existing.guestPath !== guestPath) {
        throw new Error(
          `program images: host path "${hostPath}" is already copied to "${existing.guestPath}", not "${guestPath}"`,
        )
      }
      existing.users.add(run)
      associate(run, hostPath)
    },
    release(run) {
      const hostPaths = byRun.get(run)
      if (hostPaths === undefined) return []
      byRun.delete(run)
      const removed: string[] = []
      for (const hostPath of hostPaths) {
        const copy = copies.get(hostPath)
        if (copy === undefined) continue
        copy.users.delete(run)
        if (copy.users.size === 0) {
          copies.delete(hostPath)
          removed.push(copy.guestPath)
        }
      }
      const live = new Set([...copies.values()].map((copy) => copy.guestPath))
      return [...new Set(removed)].filter((guestPath) => !live.has(guestPath))
    },
    forget() {
      copies.clear()
      byRun.clear()
    },
  }
}
