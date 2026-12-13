import { spawn } from "node:child_process"

export type ProcessEnvironment = Readonly<Record<string, string>>

export interface LaunchSpec {
  readonly program: string
  readonly args: readonly string[]
  readonly env: ProcessEnvironment
  readonly cwd: string
}

export interface CommandSpec extends LaunchSpec {
  readonly timeoutMs: number
  readonly maxOutputBytes: number
}

export interface CommandResult {
  readonly exitCode: number | null
  readonly signal: string | null
  readonly timedOut: boolean
  readonly stdout: string
  readonly stderr: string
  readonly startProblem?: string
}

export interface ProcessExit {
  readonly code: number | null
  readonly signal: string | null
}

export interface LaunchedProcess {
  readonly exited: Promise<ProcessExit>
  stop(): void
}

export interface ProcessRunner {
  run(spec: CommandSpec, signal: AbortSignal): Promise<CommandResult>
  launch(spec: LaunchSpec): LaunchedProcess
  terminate(pid: number): Promise<void>
}

export interface ProcessRunnerDeps {
  later(work: () => void, ms: number): () => void
  readonly killAfterMs?: number
}

const KILL_AFTER_MS = 10_000
const POLL_MS = 100

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as { code?: unknown }).code === "EPERM"
  }
}

function signal(pid: number, name: NodeJS.Signals) {
  try {
    process.kill(pid, name)
  } catch {}
}

class Output {
  private readonly chunks: Buffer[] = []
  private bytes = 0
  constructor(private readonly limit: number) {}

  add(chunk: Buffer) {
    if (this.bytes >= this.limit) return
    const part = chunk.subarray(0, this.limit - this.bytes)
    this.chunks.push(part)
    this.bytes += part.length
  }

  text(): string {
    return Buffer.concat(this.chunks).toString("utf8")
  }
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

export function createProcessRunner(deps: ProcessRunnerDeps): ProcessRunner {
  const killAfterMs = deps.killAfterMs ?? KILL_AFTER_MS
  const waitForExit = (pid: number, ms: number) =>
    new Promise<boolean>((resolve) => {
      let waited = 0
      const check = () => {
        if (!alive(pid)) {
          resolve(true)
          return
        }
        if (waited >= ms) {
          resolve(false)
          return
        }
        waited += POLL_MS
        deps.later(check, POLL_MS)
      }
      check()
    })
  return {
    async terminate(pid) {
      if (!alive(pid)) return
      signal(pid, "SIGTERM")
      if (await waitForExit(pid, killAfterMs)) return
      signal(pid, "SIGKILL")
      await waitForExit(pid, killAfterMs)
    },
    run(spec, stop) {
      if (stop.aborted) {
        return Promise.resolve({
          exitCode: null,
          signal: null,
          timedOut: false,
          stdout: "",
          stderr: "",
          startProblem: "the command was stopped before it started",
        })
      }
      return new Promise((resolve) => {
        const stdout = new Output(spec.maxOutputBytes)
        const stderr = new Output(spec.maxOutputBytes)
        let timedOut = false
        let startProblem: string | undefined
        const child = spawn(spec.program, [...spec.args], {
          env: { ...spec.env },
          cwd: spec.cwd,
          shell: false,
          stdio: ["ignore", "pipe", "pipe"],
        })
        const kill = () => child.kill("SIGKILL")
        const cancelTimer = deps.later(() => {
          timedOut = true
          kill()
        }, spec.timeoutMs)
        stop.addEventListener("abort", kill, { once: true })
        child.stdout.on("data", (chunk: Buffer) => stdout.add(chunk))
        child.stderr.on("data", (chunk: Buffer) => stderr.add(chunk))
        child.on("error", (error) => {
          startProblem = messageOf(error)
        })
        child.on("close", (code, killedBy) => {
          cancelTimer()
          stop.removeEventListener("abort", kill)
          resolve({
            exitCode: startProblem === undefined ? code : null,
            signal: killedBy,
            timedOut,
            stdout: stdout.text(),
            stderr: stderr.text(),
            ...(startProblem === undefined ? {} : { startProblem }),
          })
        })
      })
    },
    launch(spec) {
      const child = spawn(spec.program, [...spec.args], {
        env: { ...spec.env },
        cwd: spec.cwd,
        shell: false,
        stdio: "ignore",
      })
      let cancelKill: (() => void) | undefined
      const exited = new Promise<ProcessExit>((resolve) => {
        child.on("error", () => resolve({ code: null, signal: null }))
        child.on("exit", (code, killedBy) => {
          cancelKill?.()
          resolve({ code, signal: killedBy })
        })
      })
      return {
        exited,
        stop() {
          if (child.exitCode !== null || child.signalCode !== null) return
          child.kill("SIGTERM")
          cancelKill ??= deps.later(() => child.kill("SIGKILL"), killAfterMs)
        },
      }
    },
  }
}
