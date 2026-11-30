import type { HostEnvironment } from "./host/bridge/environment"

export function readHostEnvironment(): HostEnvironment {
  const loader = process.env.NIX_LD
  const libraryPath = process.env.NIX_LD_LIBRARY_PATH
  const nixLd = {
    ...(loader === undefined || loader === "" ? {} : { loader }),
    ...(libraryPath === undefined || libraryPath === "" ? {} : { libraryPath }),
  }
  const runtimeDir = process.env.XDG_RUNTIME_DIR
  return {
    path: process.env.PATH ?? "",
    ...(runtimeDir === undefined || !runtimeDir.startsWith("/") ? {} : { runtimeDir }),
    ...(Object.keys(nixLd).length === 0 ? {} : { nixLd }),
  }
}
