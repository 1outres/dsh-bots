import { MAX_FOLDER_ATTEMPTS, splitFileName } from "../channels/inbox"
import {
  endingOf,
  type ShellSubprocess,
  shellFailure,
  spawnShell,
  startShell,
} from "../shell-process"

const DISCARD_MS = 10_000

const SPACE_CHECK = [
  "set -eu",
  "dir=$1 want=$2",
  'mkdir -p -- "$dir"',
  "free=$(df -Pk -- \"$dir\" | awk 'NR == 2 { print $4 }')",
  'if [ -z "$free" ]; then echo "could not read the free space of $dir" >&2; exit 1; fi',
  'if [ "$free" -lt "$(( (want + 1023) / 1024 ))" ]; then',
  '  printf \'the inbox needs %s MiB but only %s MiB is free\\n\' "$(( (want + 1048575) / 1048576 ))" "$(( free / 1024 ))" >&2',
  "  exit 1",
  "fi",
].join("\n")

const RECEIVE = [
  "set -eu",
  "partial=$1",
  'mkdir -p -- "$(dirname -- "$partial")"',
  "trap 'rm -f -- \"$partial\"' EXIT",
  "trap 'exit 1' HUP INT TERM",
  ': > "$partial"',
  'cat > "$partial"',
  'bytes=$(wc -c < "$partial" | tr -d " ")',
  "sha=$(sha256sum -- \"$partial\" | awk '{ print $1 }')",
  "trap - EXIT HUP INT TERM",
  'printf \'%s %s\\n\' "$sha" "$bytes"',
].join("\n")

const COMMIT = [
  "set -eu",
  "dir=$1 stem=$2 ext=$3 partial=$4",
  'name="$stem$ext" n=1',
  'while [ -e "$dir/$name" ] || [ -L "$dir/$name" ]; do',
  "  n=$((n + 1))",
  `  if [ "$n" -gt ${MAX_FOLDER_ATTEMPTS} ]; then echo "no free file name for $stem$ext" >&2; exit 1; fi`,
  '  name="$stem ($n)$ext"',
  "done",
  'mv -- "$partial" "$dir/$name"',
  'printf %s "$dir/$name"',
].join("\n")

const DISCARD = ["set -eu", 'rm -f -- "$1"'].join("\n")

const until = (signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    if (signal.aborted) {
      resolve()
      return
    }
    signal.addEventListener("abort", () => resolve(), { once: true })
  })

const REPORT = /^([0-9a-f]{64}) (\d+)$/

export interface InboxUploadRequest {
  readonly folder: string
  readonly name: string
  readonly bytes: number
}

export interface InboxDigest {
  readonly bytes: number
  readonly sha256: string
}

export type InboxFinish =
  | { readonly kind: "saved"; readonly path: string }
  | { readonly kind: "mismatch"; readonly actual: InboxDigest }

export interface InboxUpload {
  write(chunk: Uint8Array): Promise<void>
  finish(expected: InboxDigest): Promise<InboxFinish>
  discard(): Promise<void>
}

export interface SessionInboxUploader {
  upload(request: InboxUploadRequest, signal: AbortSignal): Promise<InboxUpload>
}

export interface SessionInbox extends SessionInboxUploader {
  readonly root: string
}

type Phase = "writing" | "ended" | "closed"

async function runScript(
  subprocess: ShellSubprocess,
  cwd: string,
  script: string,
  args: readonly string[],
  signal: AbortSignal,
): Promise<string> {
  const handle = spawnShell(subprocess, cwd, script, args, { stdin: false, signal })
  const ending = endingOf(handle, await handle.done)
  const failure = shellFailure(ending)
  if (failure !== undefined) throw failure
  return ending.stdout
}

function digestOf(stdout: string): InboxDigest {
  const match = REPORT.exec(stdout.trim())
  if (match === null) throw new Error("the writer did not report the file's sha256")
  return { sha256: match[1] as string, bytes: Number(match[2]) }
}

export function createShellInboxUploader(
  subprocess: ShellSubprocess,
  cwd: string,
  newId: () => string,
): SessionInboxUploader {
  return {
    async upload(request, signal) {
      await runScript(subprocess, cwd, SPACE_CHECK, [request.folder, String(request.bytes)], signal)
      const partial = `${request.folder}/.partial.${newId()}`
      const shell = startShell(subprocess, cwd, RECEIVE, [partial], signal)
      const [stem, ext] = splitFileName(request.name)
      let phase: Phase = "writing"
      const remove = () =>
        runScript(subprocess, cwd, DISCARD, [partial], AbortSignal.timeout(DISCARD_MS))
      return {
        async write(chunk) {
          const writing = shell.write(chunk)
          writing.catch(() => {})
          await Promise.race([
            writing,
            shell.done.then((ending) => {
              const failure = shellFailure(ending)
              if (failure !== undefined) throw failure
              throw new Error("the writer stopped before it had the file")
            }),
          ])
        },
        async finish(expected) {
          const ending = await shell.end()
          phase = "ended"
          const failure = shellFailure(ending)
          if (failure !== undefined) throw failure
          const actual = digestOf(ending.stdout)
          if (actual.bytes !== expected.bytes || actual.sha256 !== expected.sha256) {
            return { kind: "mismatch", actual }
          }
          const path = await runScript(
            subprocess,
            cwd,
            COMMIT,
            [request.folder, stem, ext, partial],
            signal,
          )
          phase = "closed"
          return { kind: "saved", path }
        },
        async discard() {
          if (phase === "closed") return
          if (phase === "writing") {
            shell.terminate()
            await Promise.race([
              shell.done.catch(() => undefined),
              until(AbortSignal.timeout(DISCARD_MS)),
            ])
            phase = "ended"
          }
          await remove()
          phase = "closed"
        },
      }
    },
  }
}
