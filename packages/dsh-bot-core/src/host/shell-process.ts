export interface ShellStdin {
  write(chunk: Uint8Array, callback: (error?: Error | null) => void): unknown
  end(data?: Uint8Array, callback?: () => void): unknown
  on(event: "error", listener: (error: Error) => void): unknown
}

export interface ShellProcess {
  readonly stdin: ShellStdin | undefined
  readonly collected: {
    readonly stdout?: {
      readFrom(offset: number): { readonly text: string; readonly lossy?: boolean }
    }
    readonly stderr?: {
      readFrom(offset: number): { readonly text: string; readonly lossy?: boolean }
    }
  }
  readonly done: Promise<{ readonly exitCode: number | null; readonly signal: string | null }>
  terminate(): void
}

export interface ShellSubprocess {
  spawn(spec: {
    argv: readonly string[]
    cwd: string
    stdio: {
      stdin: "pipe" | "ignore"
      stdout: { maxBytes: number }
      stderr: { maxBytes: number }
    }
    graceMs: number
    signal: AbortSignal
  }): ShellProcess
}

export interface ShellEnding {
  readonly exitCode: number | null
  readonly signal: string | null
  readonly stdout: string
  readonly stderr: string
}

export interface ShellRun {
  readonly done: Promise<ShellEnding>
  write(chunk: Uint8Array): Promise<void>
  end(): Promise<ShellEnding>
  terminate(): void
}

export const SHELL_OUTPUT_BYTES = 16 * 1024
export const SHELL_GRACE_MS = 2000

export function spawnShell(
  subprocess: ShellSubprocess,
  cwd: string,
  script: string,
  args: readonly string[],
  options: { readonly stdin: boolean; readonly signal: AbortSignal },
): ShellProcess {
  const handle = subprocess.spawn({
    argv: ["sh", "-c", script, "sh", ...args],
    cwd,
    stdio: {
      stdin: options.stdin ? "pipe" : "ignore",
      stdout: { maxBytes: SHELL_OUTPUT_BYTES },
      stderr: { maxBytes: SHELL_OUTPUT_BYTES },
    },
    graceMs: SHELL_GRACE_MS,
    signal: options.signal,
  })
  if (options.stdin) handle.stdin?.on("error", () => {})
  return handle
}

export function endingOf(
  handle: ShellProcess,
  exit: { readonly exitCode: number | null; readonly signal: string | null },
): ShellEnding {
  return {
    exitCode: exit.exitCode,
    signal: exit.signal,
    stdout: handle.collected.stdout?.readFrom(0).text ?? "",
    stderr: handle.collected.stderr?.readFrom(0).text ?? "",
  }
}

export function shellStatus(ending: ShellEnding): string {
  return ending.signal === null ? `exit ${ending.exitCode}` : ending.signal
}

export function shellFailure(ending: ShellEnding): Error | undefined {
  if (ending.exitCode === 0) return undefined
  const stderr = ending.stderr.trim()
  const status = shellStatus(ending)
  return new Error(stderr.length > 0 ? `${stderr} (${status})` : `the writer failed (${status})`)
}

export function startShell(
  subprocess: ShellSubprocess,
  cwd: string,
  script: string,
  args: readonly string[],
  signal: AbortSignal,
): ShellRun {
  const handle = spawnShell(subprocess, cwd, script, args, { stdin: true, signal })
  const stdin = handle.stdin
  if (stdin === undefined) throw new Error("the environment gave the writer no stdin")
  const done = handle.done.then((exit) => endingOf(handle, exit))
  done.catch(() => {})
  return {
    done,
    write(chunk) {
      return new Promise<void>((resolve, reject) => {
        stdin.write(chunk, (error) => (error ? reject(error) : resolve()))
      })
    },
    async end() {
      const closed = new Promise<void>((resolve) => {
        stdin.end(undefined, () => resolve())
      })
      await Promise.race([closed, done.catch(() => undefined)])
      return done
    },
    terminate() {
      handle.terminate()
    },
  }
}
