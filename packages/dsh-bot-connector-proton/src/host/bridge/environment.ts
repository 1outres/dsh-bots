import type { BridgeLayout } from "./layout"
import type { ProcessEnvironment } from "./process"

export interface NixLd {
  readonly loader?: string
  readonly libraryPath?: string
}

export interface HostEnvironment {
  readonly path: string
  readonly nixLd?: NixLd
  readonly runtimeDir?: string
}

export const BRIDGE_ARGUMENTS = ["--grpc", "--no-window", "--parent-pid"] as const

export const bridgeArguments = (parentPid: number): readonly string[] => [
  ...BRIDGE_ARGUMENTS,
  String(parentPid),
]

export const NO_BUS = "no-bus"

export function absolutePath(path: string): string {
  const kept: string[] = []
  for (const entry of path.split(":")) {
    if (entry.startsWith("/") && !kept.includes(entry)) kept.push(entry)
  }
  return kept.join(":")
}

export function bridgeEnvironment(layout: BridgeLayout, host: HostEnvironment): ProcessEnvironment {
  return {
    PATH: absolutePath(host.path),
    HOME: layout.home,
    GNUPGHOME: layout.gnupg,
    PASSWORD_STORE_DIR: layout.pass,
    XDG_CONFIG_HOME: layout.config,
    XDG_DATA_HOME: layout.data,
    XDG_CACHE_HOME: layout.cache,
    TMPDIR: layout.tmp,
    DBUS_SESSION_BUS_ADDRESS: `unix:path=${layout.tmp}/${NO_BUS}`,
    ...(host.nixLd?.loader === undefined ? {} : { NIX_LD: host.nixLd.loader }),
    ...(host.nixLd?.libraryPath === undefined
      ? {}
      : { NIX_LD_LIBRARY_PATH: host.nixLd.libraryPath }),
  }
}
