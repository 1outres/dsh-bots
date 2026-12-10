import { SPACE_LIMITS, spaceBytesText } from "../../shared/spaces"
import type { FileTarget } from "../files"
import {
  contentTypeOf,
  SPACE_ENTRY,
  type SpacePathProblem,
  segmentProblem,
  spaceDirectoryOf,
} from "./paths"

export interface SnapshotFs {
  resolve(path: string, options?: { cwd?: string; signal?: AbortSignal }): Promise<FileTarget>
  contains(parent: FileTarget, child: FileTarget): boolean
  lstat(
    path: string,
    options?: { cwd?: string },
    signal?: AbortSignal,
  ): Promise<
    | { readonly type: "file" | "directory" | "symlink" | "other"; readonly size?: number }
    | undefined
  >
  listDir(
    target: FileTarget,
    signal?: AbortSignal,
  ): Promise<
    readonly {
      readonly name: string
      readonly type: "file" | "directory" | "other"
      readonly size?: number
    }[]
  >
  readBytes(
    target: FileTarget,
    signal: AbortSignal | undefined,
    maxBytes: number,
  ): Promise<Uint8Array>
}

export interface SnapshotFile {
  readonly path: string
  readonly type: string
  readonly bytes: number
  readonly target: FileTarget
}

export type SnapshotResult =
  | { readonly ok: true; readonly files: readonly SnapshotFile[]; readonly bytes: number }
  | { readonly ok: false; readonly violations: readonly string[] }

export type SnapshotFileRead =
  | { readonly ok: true; readonly data: Uint8Array }
  | { readonly ok: false; readonly violation: string }

const MAX_DEPTH = 16

const PROBLEM_TEXT: Readonly<Record<SpacePathProblem, string>> = {
  segment: "has a name with a control character, '/' or '\\'",
  hidden: "is hidden",
  reserved: "uses the reserved name _dsh",
}

export async function planSnapshot(
  fs: SnapshotFs,
  workspace: string,
  slug: string,
  signal: AbortSignal,
): Promise<SnapshotResult> {
  const directory = spaceDirectoryOf(slug)
  const top = await fs.lstat(directory, { cwd: workspace }, signal)
  if (top?.type !== "directory") {
    return { ok: false, violations: [`${directory}/ is not a directory in your workspace`] }
  }
  const root = await fs.resolve(directory, { cwd: workspace, signal })
  const violations: string[] = []
  const found: SnapshotFile[] = []
  let total = 0

  const walk = async (target: FileTarget, prefix: string, depth: number): Promise<void> => {
    if (depth > MAX_DEPTH) {
      violations.push(`${prefix} is nested deeper than ${MAX_DEPTH} directories`)
      return
    }
    for (const entry of await fs.listDir(target, signal)) {
      const path = `${prefix}${entry.name}`
      if (entry.name.startsWith(".")) continue
      const problem = segmentProblem(entry.name, prefix === "")
      if (problem !== undefined) {
        violations.push(`${path} ${PROBLEM_TEXT[problem]}`)
        continue
      }
      const info = await fs.lstat(`${directory}/${path}`, { cwd: workspace }, signal)
      if (info === undefined) continue
      if (info.type === "symlink") {
        violations.push(`${path} is a symbolic link; publish the file itself`)
        continue
      }
      const child = await fs.resolve(`${directory}/${path}`, { cwd: workspace, signal })
      if (!fs.contains(root, child)) {
        violations.push(`${path} resolves outside ${directory}/`)
        continue
      }
      if (info.type === "directory") {
        await walk(child, `${path}/`, depth + 1)
        continue
      }
      if (info.type !== "file") {
        violations.push(`${path} is not a regular file`)
        continue
      }
      const size = info.size ?? entry.size ?? 0
      if (size > SPACE_LIMITS.fileBytes) {
        violations.push(
          `${path} has ${spaceBytesText(size)}, more than ${spaceBytesText(SPACE_LIMITS.fileBytes)} per file`,
        )
        continue
      }
      total += size
      found.push({ path, type: contentTypeOf(path), bytes: size, target: child })
    }
  }

  await walk(root, "", 0)
  if (found.length > SPACE_LIMITS.filesPerRevision) {
    violations.push(
      `${found.length} files, more than ${SPACE_LIMITS.filesPerRevision} per revision`,
    )
  }
  if (total > SPACE_LIMITS.revisionBytes) {
    violations.push(
      `${spaceBytesText(total)} in all, more than ${spaceBytesText(SPACE_LIMITS.revisionBytes)} per revision`,
    )
  }
  if (!found.some((file) => file.path === SPACE_ENTRY)) {
    violations.push(`there is no ${directory}/${SPACE_ENTRY}, the page a Space opens with`)
  }
  if (violations.length > 0) return { ok: false, violations }
  return {
    ok: true,
    files: found.sort((left, right) => (left.path < right.path ? -1 : 1)),
    bytes: total,
  }
}

export async function readSnapshotFile(
  fs: SnapshotFs,
  file: SnapshotFile,
  signal: AbortSignal,
): Promise<SnapshotFileRead> {
  const data = await fs.readBytes(file.target, signal, SPACE_LIMITS.fileBytes + 1)
  return data.length > SPACE_LIMITS.fileBytes
    ? {
        ok: false,
        violation: `${file.path} grew past ${spaceBytesText(SPACE_LIMITS.fileBytes)} while it was read`,
      }
    : { ok: true, data }
}
