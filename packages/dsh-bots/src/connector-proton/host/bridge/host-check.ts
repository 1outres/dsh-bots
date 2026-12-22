import { constants } from "node:fs"
import { access } from "node:fs/promises"
import { delimiter, isAbsolute, join } from "node:path"
import type { ConnectionProviderFailureCode } from "@loutres/dsh-bot-core"
import type { CommandResult, CommandSpec, ProcessEnvironment } from "./process"

export const LOADER = "/lib64/ld-linux-x86-64.so.2"
export const NIXOS_MARKER = "/etc/NIXOS"

export interface HostCheckDeps {
  readonly platform: string
  readonly arch: string
  exists(path: string): Promise<boolean>
  findExecutable(name: string): Promise<string | undefined>
  run(spec: CommandSpec, signal: AbortSignal): Promise<CommandResult>
}

export interface HostTools {
  readonly gpg: string
  readonly pass: string
  readonly gpgconf: string
  readonly nixos: boolean
}

export interface BridgeBinary {
  readonly binary: string
  readonly version: string
  readonly environment: ProcessEnvironment
  readonly cwd: string
}

export class HostCheckError extends Error {
  override readonly name = "HostCheckError"

  constructor(
    message: string,
    readonly code: ConnectionProviderFailureCode,
  ) {
    super(message)
  }
}

const NIX_LD_HINT =
  "On NixOS, turn on nix-ld (programs.nix-ld.enable = true) and add libsecret, glib and libfido2 to programs.nix-ld.libraries, so they are in NIX_LD_LIBRARY_PATH."
const LIBRARIES_HINT = "Install libsecret, glib and libfido2."

const loaderLine = (stderr: string) => {
  const line = stderr
    .split("\n")
    .map((each) => each.trim())
    .find((each) => each !== "")
  if (line === undefined) return undefined
  const at = line.indexOf("error while loading")
  return (at === -1 ? line : line.slice(at)).slice(0, 300)
}

export async function checkHost(deps: Omit<HostCheckDeps, "run">): Promise<HostTools> {
  if (deps.platform !== "linux" || deps.arch !== "x64") {
    throw new HostCheckError(
      `Proton Mail Bridge runs only on Linux x86_64; this Host is ${deps.platform} ${deps.arch}`,
      "unsupported-host",
    )
  }
  const nixos = await deps.exists(NIXOS_MARKER)
  if (!(await deps.exists(LOADER))) {
    throw new HostCheckError(
      `this Host has no ${LOADER}, which Proton Mail Bridge needs.${nixos ? ` ${NIX_LD_HINT}` : ""}`,
      "missing-loader",
    )
  }
  const pass = await deps.findExecutable("pass")
  if (pass === undefined)
    throw new HostCheckError("pass is not installed on the Host (install pass)", "missing-pass")
  const gpg = await deps.findExecutable("gpg")
  if (gpg === undefined)
    throw new HostCheckError("gpg is not installed on the Host (install GnuPG)", "missing-gpg")
  const gpgconf = await deps.findExecutable("gpgconf")
  if (gpgconf === undefined) {
    throw new HostCheckError(
      "gpgconf is not installed on the Host (install GnuPG)",
      "missing-gpgconf",
    )
  }
  return { gpg, pass, gpgconf, nixos }
}

export async function checkBridge(
  deps: Pick<HostCheckDeps, "run">,
  host: Pick<HostTools, "nixos">,
  bridge: BridgeBinary,
  signal: AbortSignal,
): Promise<void> {
  const hint = host.nixos ? NIX_LD_HINT : LIBRARIES_HINT
  const result = await deps.run(
    {
      program: bridge.binary,
      args: ["--version"],
      env: bridge.environment,
      cwd: bridge.cwd,
      timeoutMs: 60_000,
      maxOutputBytes: 16 * 1024,
    },
    signal,
  )
  if (result.exitCode !== 0) {
    const why =
      result.startProblem ?? (result.timedOut ? "it took too long" : loaderLine(result.stderr))
    throw new HostCheckError(
      `Proton Mail Bridge could not start${why === undefined ? "" : ` (${why})`}. ${hint}`,
      "bridge-start",
    )
  }
  if (!result.stdout.includes(`Proton Mail Bridge ${bridge.version}`)) {
    throw new HostCheckError(
      `the bridge said it is not version ${bridge.version}`,
      "bridge-version",
    )
  }
}

export async function pathExists(path: string): Promise<boolean> {
  try {
    await access(path, constants.F_OK)
    return true
  } catch {
    return false
  }
}

export function executablesOn(path: string): (name: string) => Promise<string | undefined> {
  const directories = path.split(delimiter).filter((each) => isAbsolute(each))
  return async (name) => {
    for (const directory of directories) {
      const candidate = join(directory, name)
      try {
        await access(candidate, constants.X_OK)
        return candidate
      } catch {}
    }
    return undefined
  }
}
