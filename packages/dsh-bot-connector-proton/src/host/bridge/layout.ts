import { createHash } from "node:crypto"
import { lstat } from "node:fs/promises"
import { join } from "node:path"
import { privateDirectory } from "./install"

export const SOCKET_PATH_LIMIT = 107
const SOCKET_NAME = "bridge0000"

export interface BridgeLayout {
  readonly root: string
  readonly home: string
  readonly gnupg: string
  readonly pass: string
  readonly config: string
  readonly data: string
  readonly cache: string
  readonly tmp: string
  readonly runtimeDir?: string
  readonly settings: string
  readonly serverConfig: string
  readonly lock: string
  readonly certificates: string
}

export interface LayoutHost {
  readonly runtimeDir?: string
}

const fits = (directory: string) =>
  Buffer.byteLength(join(directory, SOCKET_NAME)) <= SOCKET_PATH_LIMIT

export function bridgeLayout(dataDirectory: string, host: LayoutHost): BridgeLayout {
  const root = join(dataDirectory, "proton-bridge")
  const config = join(root, "config")
  const settings = join(config, "protonmail", "bridge-v3")
  const cache = join(root, "cache")
  const inside = join(root, "tmp")
  const tag = createHash("sha256").update(root).digest("hex").slice(0, 12)
  const outside =
    host.runtimeDir === undefined ? undefined : join(host.runtimeDir, `dsh-proton-bridge-${tag}`)
  const tmp = fits(inside) || outside === undefined ? inside : outside
  return {
    root,
    home: join(root, "home"),
    gnupg: join(root, "gnupg"),
    pass: join(root, "pass"),
    config,
    data: join(root, "data"),
    cache,
    tmp,
    ...(tmp === outside && host.runtimeDir !== undefined ? { runtimeDir: host.runtimeDir } : {}),
    settings,
    serverConfig: join(settings, "grpcServerConfig.json"),
    lock: join(cache, "protonmail", "bridge-v3", "bridge-v3.lock"),
    certificates: join(root, "certificates"),
  }
}

async function checkRuntimeDir(path: string, uid: number): Promise<void> {
  const stat = await lstat(path)
  if (!stat.isDirectory() || stat.isSymbolicLink()) {
    throw new Error(`XDG_RUNTIME_DIR ${path} is not a directory`)
  }
  if (stat.uid !== uid) throw new Error(`XDG_RUNTIME_DIR ${path} does not belong to this user`)
  if ((stat.mode & 0o077) !== 0) throw new Error(`XDG_RUNTIME_DIR ${path} is open to other users`)
}

export async function prepareLayout(layout: BridgeLayout, uid: number): Promise<void> {
  if (!fits(layout.tmp)) {
    throw new Error(
      `the path ${layout.tmp} is too long for the socket of Proton Mail Bridge, and XDG_RUNTIME_DIR is not set; use a shorter DSH home or set XDG_RUNTIME_DIR`,
    )
  }
  if (layout.runtimeDir !== undefined) await checkRuntimeDir(layout.runtimeDir, uid)
  await privateDirectory(layout.root, uid)
  for (const path of [
    layout.home,
    layout.gnupg,
    layout.pass,
    layout.config,
    join(layout.config, "protonmail"),
    layout.settings,
    layout.data,
    layout.cache,
    layout.tmp,
    layout.certificates,
  ]) {
    await privateDirectory(path, uid)
  }
}
