import { createHash, randomUUID } from "node:crypto"
import { chmod, lstat, mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { extractEntry } from "./archive"
import type { Download } from "./download"
import { BRIDGE_ENTRY, type BridgeRelease } from "./release"
import { MAX_BINARY_BYTES, signedArchive } from "./signed-archive"

export interface BridgeInstallerDeps {
  readonly release: BridgeRelease
  readonly directory: string
  readonly download: Download
  readonly uid: number
}

export interface BridgeInstaller {
  install(progress: (step: string) => void, signal: AbortSignal): Promise<string>
  verify(path: string): Promise<void>
}

export class BridgeInstallError extends Error {
  override readonly name = "BridgeInstallError"
}

const TEMPORARY_PREFIX = ".bridge-"

export const bridgeBinaries = (directory: string) => join(directory, "bridge")

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex")

export async function privateDirectory(path: string, uid: number): Promise<void> {
  await mkdir(path, { recursive: true, mode: 0o700 })
  const before = await lstat(path)
  if (!before.isDirectory() || before.isSymbolicLink()) {
    throw new BridgeInstallError(`${path} is not a directory`)
  }
  if (before.uid !== uid) throw new BridgeInstallError(`${path} does not belong to this user`)
  await chmod(path, 0o700)
  const after = await lstat(path)
  if (after.uid !== uid || (after.mode & 0o077) !== 0) {
    throw new BridgeInstallError(`${path} is open to other users`)
  }
}

async function matches(path: string, expected: string): Promise<boolean> {
  let stat: Awaited<ReturnType<typeof lstat>>
  try {
    stat = await lstat(path)
  } catch {
    return false
  }
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_BINARY_BYTES) return false
  return sha256(await readFile(path)) === expected
}

export function createBridgeInstaller(deps: BridgeInstallerDeps): BridgeInstaller {
  const { release } = deps
  const label = `Proton Mail Bridge ${release.version}`
  const root = bridgeBinaries(deps.directory)
  const versionDirectory = join(root, release.version)
  const binaryPath = join(versionDirectory, BRIDGE_ENTRY)

  const tidy = async () => {
    for (const name of await readdir(root)) {
      if (name !== release.version) await rm(join(root, name), { recursive: true, force: true })
    }
    for (const name of await readdir(versionDirectory)) {
      if (name.startsWith(TEMPORARY_PREFIX)) {
        await rm(join(versionDirectory, name), { recursive: true, force: true })
      }
    }
  }

  const place = async (binary: Uint8Array) => {
    const temporary = join(versionDirectory, `${TEMPORARY_PREFIX}${randomUUID()}`)
    try {
      await writeFile(temporary, binary, { flag: "wx", mode: 0o700 })
      await chmod(temporary, 0o700)
      await rename(temporary, binaryPath)
    } catch (error) {
      await rm(temporary, { force: true })
      throw error
    }
  }

  return {
    async install(progress, signal) {
      progress(`Checking ${label}`)
      await privateDirectory(deps.directory, deps.uid)
      await privateDirectory(root, deps.uid)
      await privateDirectory(versionDirectory, deps.uid)
      await tidy()
      if (await matches(binaryPath, release.binarySha256)) {
        await chmod(binaryPath, 0o700)
        return binaryPath
      }
      const archive = await signedArchive(release, deps.download, signal, progress)
      if (sha256(archive) !== release.archiveSha256) {
        throw new BridgeInstallError(
          `the downloaded ${label} does not match its pinned SHA-256, so it is not used`,
        )
      }
      progress(`Installing ${label}`)
      const binary = await extractEntry(archive, BRIDGE_ENTRY, MAX_BINARY_BYTES)
      if (sha256(binary) !== release.binarySha256) {
        throw new BridgeInstallError(
          `the bridge in ${label} does not match its pinned SHA-256, so it is not used`,
        )
      }
      await place(binary)
      return binaryPath
    },
    async verify(path) {
      if (!(await matches(path, release.binarySha256))) {
        throw new BridgeInstallError("the installed bridge no longer matches its pinned SHA-256")
      }
    },
  }
}
