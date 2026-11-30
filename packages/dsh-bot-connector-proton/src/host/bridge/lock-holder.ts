import { readFile, readlink, stat } from "node:fs/promises"
import { basename, dirname, join, sep } from "node:path"
import { BRIDGE_ENTRY } from "./release"
import type { BridgeHolder } from "./supervisor"

const missing = (error: unknown) => (error as { code?: unknown } | null)?.code === "ENOENT"

function deviceOf(dev: number): string {
  const value = BigInt(dev)
  const major = ((value >> 8n) & 0xfffn) | ((value >> 32n) & ~0xfffn)
  const minor = (value & 0xffn) | ((value >> 12n) & ~0xffn)
  return `${major.toString(16).padStart(2, "0")}:${minor.toString(16).padStart(2, "0")}`
}

function flockHolder(locks: string, device: string, inode: number): number | undefined {
  for (const line of locks.split("\n")) {
    const fields = line.trim().split(/\s+/)
    if (fields[1] !== "FLOCK") continue
    const [major, minor, file] = (fields[5] ?? "").split(":")
    if (file !== String(inode) || `${major}:${minor}` !== device) continue
    const pid = Number(fields[4])
    if (Number.isInteger(pid) && pid > 0) return pid
  }
  return undefined
}

const DELETED = " (deleted)"

export async function lockHolder(
  lock: string,
  binaries: string,
  proc = "/proc",
): Promise<BridgeHolder | undefined> {
  let file: Awaited<ReturnType<typeof stat>>
  try {
    file = await stat(lock)
  } catch (error) {
    if (missing(error)) return undefined
    throw error
  }
  const pid = flockHolder(await readFile(join(proc, "locks"), "utf8"), deviceOf(file.dev), file.ino)
  if (pid === undefined) return undefined
  let exe: string
  try {
    exe = await readlink(join(proc, String(pid), "exe"))
  } catch (error) {
    if (missing(error)) return undefined
    return { pid, ours: false }
  }
  const path = exe.endsWith(DELETED) ? exe.slice(0, -DELETED.length) : exe
  const ours = basename(path) === BRIDGE_ENTRY && dirname(dirname(path)) + sep === binaries + sep
  return { pid, ours }
}
