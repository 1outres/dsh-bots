import {
  endingOf,
  type ShellProcess,
  type ShellSubprocess,
  shellFailure,
  spawnShell,
} from "../shell-process"
import type { InboxWriter } from "./inbox"
import { MAX_FOLDER_ATTEMPTS } from "./inbox"

export type EnvironmentWriteProcess = ShellProcess
export type EnvironmentWriteSubprocess = ShellSubprocess

const CREATE_FOLDER = [
  "set -eu",
  "root=$1 base=$2 name=$2 n=1",
  'mkdir -p -- "$root"',
  "while :; do",
  '  if mkdir -- "$root/$name" 2>/dev/null; then printf %s "$root/$name"; exit 0; fi',
  '  [ -e "$root/$name" ] || mkdir -- "$root/$name"',
  "  n=$((n + 1))",
  `  if [ "$n" -gt ${MAX_FOLDER_ATTEMPTS} ]; then echo "no free folder name for $base" >&2; exit 1; fi`,
  '  name="$base-$n"',
  "done",
].join("\n")

const WRITE_FILE = [
  "set -eu",
  "dir=$1 name=$2",
  'tmp=$(mktemp -- "$dir/.partial.XXXXXX")',
  "trap 'rm -f -- \"$tmp\"' EXIT",
  'cat > "$tmp"',
  'if [ -e "$dir/$name" ] || [ -L "$dir/$name" ]; then echo "$dir/$name already exists" >&2; exit 1; fi',
  'mv -- "$tmp" "$dir/$name"',
  "trap - EXIT",
  'printf %s "$dir/$name"',
].join("\n")

function shellRunner(subprocess: EnvironmentWriteSubprocess, cwd: string) {
  return async (
    script: string,
    args: readonly string[],
    data: Uint8Array | undefined,
    signal: AbortSignal,
  ) => {
    signal.throwIfAborted()
    const handle = spawnShell(subprocess, cwd, script, args, {
      stdin: data !== undefined,
      signal,
    })
    if (data !== undefined) {
      const stdin = handle.stdin
      if (stdin === undefined) throw new Error("the environment gave the writer no stdin")
      stdin.end(data)
    }
    const ending = endingOf(handle, await handle.done)
    const failure = shellFailure(ending)
    if (failure !== undefined) throw failure
    if (ending.stdout.length === 0) throw new Error("the writer named no path")
    return ending.stdout
  }
}

export function createShellInboxWriter(
  subprocess: EnvironmentWriteSubprocess,
  cwd: string,
): InboxWriter {
  const run = shellRunner(subprocess, cwd)
  return {
    createFolder: (root, base, signal) => run(CREATE_FOLDER, [root, base], undefined, signal),
    writeFile: (folder, name, data, signal) => run(WRITE_FILE, [folder, name], data, signal),
  }
}
