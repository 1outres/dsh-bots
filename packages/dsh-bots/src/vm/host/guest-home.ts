import { shellQuote } from "./ssh-config"

export const SAVED_HOMES_DIR = ".dsh-vm-migrate"
export const SAVED_HOME_FILE = "home.tar"

const KEPT_OUT = ["./workspace", "./.ssh", "./.cache", "./lost+found"] as const
const SHA256_LINE = /^([0-9a-f]{64}) [ *](.+)$/

export interface ArtifactDigest {
  readonly path: string
  readonly sha256: string
}

export function stampOf(now: number): string {
  return new Date(now)
    .toISOString()
    .replaceAll(/[-:]/g, "")
    .replace(/\.\d+Z$/, "Z")
}

export function savedHomeDirOf(workspace: string, stamp: string): string {
  return `${workspace}/${SAVED_HOMES_DIR}/${stamp}`
}

function excludes(): string {
  return ["--anchored", ...KEPT_OUT.map((path) => `--exclude=${shellQuote(path)}`), '"$@"'].join(
    " ",
  )
}

function workspaceExclude(workspace: string): string {
  return `ws=${shellQuote(workspace)}; case "$ws" in "$HOME"/*) set -- "--exclude=./${"$"}{ws#"$HOME"/}" ;; *) set -- ;; esac`
}

export function saveHomeScript(dir: string, workspace: string): string {
  const quoted = shellQuote(dir)
  const part = shellQuote(`${dir}/${SAVED_HOME_FILE}.part`)
  const file = shellQuote(`${dir}/${SAVED_HOME_FILE}`)
  return [
    "set -eu",
    `mkdir -p -- ${quoted}`,
    'cd -- "$HOME"',
    workspaceExclude(workspace),
    "code=0",
    `tar ${excludes()} -cpf ${part} . || code=$?`,
    `if [ "$code" -gt 1 ]; then rm -f -- ${part}; exit "$code"; fi`,
    `tar -tf ${part} >/dev/null`,
    `mv -- ${part} ${file}`,
    "sync",
  ].join("\n")
}

export function restoreHomeScript(dir: string, workspace: string): string {
  const file = shellQuote(`${dir}/${SAVED_HOME_FILE}`)
  return [
    "set -eu",
    `test -f ${file} || { echo "${dir}/${SAVED_HOME_FILE} is missing" >&2; exit 3; }`,
    'cd -- "$HOME"',
    workspaceExclude(workspace),
    `tar ${excludes()} -xpf ${file}`,
    `rm -rf -- ${shellQuote(dir)}`,
    `rmdir -- ${shellQuote(`${workspace}/${SAVED_HOMES_DIR}`)} 2>/dev/null || true`,
  ].join("\n")
}

export function digestScript(paths: readonly string[]): string {
  return `sha256sum -- ${paths.map(shellQuote).join(" ")}`
}

export function digestsOf(stdout: string): ReadonlyMap<string, string> {
  const found = new Map<string, string>()
  for (const line of stdout.split("\n")) {
    const match = SHA256_LINE.exec(line)
    if (match?.[1] !== undefined && match[2] !== undefined) found.set(match[2], match[1])
  }
  return found
}

export function driftOf(
  expected: readonly ArtifactDigest[],
  found: ReadonlyMap<string, string>,
): readonly string[] {
  return expected
    .filter((artifact) => found.get(artifact.path) !== artifact.sha256)
    .map((artifact) =>
      found.has(artifact.path)
        ? `${artifact.path} differs from sha256 ${artifact.sha256}`
        : `${artifact.path} is missing`,
    )
}
