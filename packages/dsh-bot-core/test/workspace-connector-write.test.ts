import { mkdtemp, rm, symlink } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Writable } from "node:stream"
import {
  type RunnerFailureRule,
  type SandboxExecutionPolicy,
  sandboxDenialMarker,
} from "@deepseek-ai/dsh-sandbox"
import type { SubprocessSpawnSpec } from "@deepseek-ai/dsh-subprocess"
import { describe, expect, it } from "vitest"
import {
  createWorkspaceWriting,
  type WorkspaceProcesses,
  type WorkspaceSandbox,
  type WorkspaceShell,
  writeFileArgv,
} from "../src/host/workspace-connectors/write"

interface Confinement {
  readonly argv: readonly string[]
  readonly policy: SandboxExecutionPolicy
  readonly signal: AbortSignal | undefined
}

const policyOf = (
  mode: SandboxExecutionPolicy["mode"] = "workspace-write",
  workspaceRoot = "/w",
): SandboxExecutionPolicy => ({ mode, workspaceRoot })

interface Options {
  readonly policy?: SandboxExecutionPolicy
  readonly confineError?: Error
  readonly confinedArgv?: readonly string[]
  readonly exitCode?: number | null
  readonly termSignal?: NodeJS.Signals | null
  readonly stderr?: string
  readonly denialSignatures?: readonly string[]
  readonly runnerRules?: readonly RunnerFailureRule[]
  readonly noStdin?: boolean
  readonly doneError?: Error
  readonly spawnError?: Error
  readonly timeoutOnSpawn?: boolean
  readonly deadlineAtSpawn?: boolean
  readonly onSpawn?: () => void
  readonly shell?: WorkspaceShell | "unknown"
}

function harness(options: Options = {}) {
  const shellOf = (): WorkspaceShell | undefined =>
    options.shell === undefined ? "posix" : options.shell === "unknown" ? undefined : options.shell
  const confinements: Confinement[] = []
  const spawns: SubprocessSpawnSpec[] = []
  const inputs: Uint8Array[] = []
  const deadline = new AbortController()
  const outcome = {
    exitCode: options.exitCode === undefined ? 0 : options.exitCode,
    signal: options.termSignal ?? null,
  }
  let ended = false
  let terminated = false
  const sandbox: WorkspaceSandbox = {
    async confine(argv, policy, signal) {
      if (options.confineError !== undefined) throw options.confineError
      confinements.push({ argv, policy, signal })
      return {
        argv: [...(options.confinedArgv ?? argv)],
        enforcement: "full",
        denialSignatures: options.denialSignatures ?? ["read-only file system"],
        runnerFailureRules: options.runnerRules ?? [{ fatalSignatures: ["bwrap:"] }],
      }
    },
  }
  const processes: WorkspaceProcesses = {
    async terminalEnvironment() {
      return { platform: options.shell === "windows" ? "windows" : "posix" }
    },
    spawn(spec) {
      let settle!: (value: typeof outcome) => void
      let fail!: (error: Error) => void
      const done = new Promise<typeof outcome>((resolve, reject) => {
        settle = resolve
        fail = reject
      })
      if (options.timeoutOnSpawn === true) {
        settle(outcome)
        deadline.abort()
      }
      if (options.deadlineAtSpawn === true) deadline.abort()
      if (options.spawnError !== undefined) throw options.spawnError
      spawns.push(spec)
      if (options.doneError !== undefined) fail(options.doneError)
      options.onSpawn?.()
      const stdin =
        options.noStdin === true
          ? undefined
          : new Writable({
              write(chunk: Uint8Array, _encoding, callback) {
                inputs.push(new Uint8Array(chunk))
                callback()
              },
              final(callback) {
                ended = true
                settle(outcome)
                callback()
              },
            })
      const stderr = {
        readFrom() {
          return { text: options.stderr ?? "", nextOffset: 0, lossy: false }
        },
      }
      return {
        stdin,
        collected: { stderr },
        done,
        terminate() {
          terminated = true
        },
      }
    },
  }
  const writer = (policy: SandboxExecutionPolicy = options.policy ?? policyOf()) =>
    createWorkspaceWriting({
      sandbox: () => sandbox,
      processes: () => processes,
      shell: () => shellOf(),
      policy: () => policy,
      deadline: () => deadline.signal,
    })
  return {
    writer,
    confinements,
    spawns,
    inputs,
    deadline,
    ended: () => ended,
    terminated: () => terminated,
  }
}

const request = (path = "/w/a.txt", mode?: number) => ({
  sessionId: "dev",
  cwd: "/w",
  path,
  data: new Uint8Array([1, 2, 3]),
  ...(mode === undefined ? {} : { mode }),
})

const runnerError = (code: string, program: string) =>
  Object.assign(new Error(`spawn ${program} ${code}`), {
    code,
    syscall: `spawn ${program}`,
  })

describe("the argv of a Workspace file write", () => {
  it("runs one sh script with the path and the octal mode as arguments", () => {
    const argv = writeFileArgv("/w/a.txt", 0o600)
    expect(argv).toHaveLength(6)
    expect(argv.slice(0, 2)).toEqual(["sh", "-c"])
    expect(argv[3]).toBe("sh")
    expect(argv.slice(4)).toEqual(["/w/a.txt", "600"])
    expect(argv[2]).toContain('tmp=$(mktemp -- "$dir/.dsh-connector.XXXXXX")')
    expect(argv[2]).toContain('mv -f -- "$tmp" "$target"')
  })

  it("leaves the mode argument empty when the caller gives none", () => {
    expect(writeFileArgv("/w/a.txt", undefined)[5]).toBe("")
  })

  it("keeps a hostile path out of the script text", () => {
    const path = '/w/a"; rm -rf /; echo "$(touch /w/x)'
    const argv = writeFileArgv(path, 0o644)
    expect(argv[2]).not.toContain(path)
    expect(argv.slice(4)).toEqual([path, "644"])
  })
})

describe("a Workspace file write", () => {
  it("wraps the write script in the session's sandbox policy", async () => {
    const h = harness()
    await h.writer().write(request())
    const argv = writeFileArgv("/w/a.txt", undefined)
    expect(h.confinements).toHaveLength(1)
    expect(h.confinements[0]?.argv).toEqual(argv)
    expect(h.confinements[0]?.policy).toEqual(policyOf())
    expect(h.spawns).toHaveLength(1)
    expect(h.spawns[0]?.cwd).toBe("/w")
    expect(h.spawns[0]?.stdio).toEqual({
      stdin: "pipe",
      stdout: { maxBytes: 4096 },
      stderr: { maxBytes: 4096 },
    })
    expect(h.spawns[0]?.graceMs).toBe(2000)
  })

  it("spawns the argv that confine returned", async () => {
    const confinedArgv = ["/usr/bin/bwrap", "--", ...writeFileArgv("/w/a.txt", undefined)]
    const h = harness({ confinedArgv })
    await h.writer().write(request())
    expect(h.spawns[0]?.argv).toEqual(confinedArgv)
    expect(h.spawns[0]?.argv[0]).toBe("/usr/bin/bwrap")
  })

  it("passes the caller's mode to the script", async () => {
    const h = harness()
    await h.writer().write(request("/w/a.txt", 0o640))
    expect(h.confinements[0]?.argv.slice(4)).toEqual(["/w/a.txt", "640"])
  })

  it("writes the bytes to the command's stdin and closes it", async () => {
    const h = harness()
    await h.writer().write(request())
    expect(h.inputs).toHaveLength(1)
    expect(h.inputs[0]).toEqual(new Uint8Array([1, 2, 3]))
    expect(h.ended()).toBe(true)
  })

  it("runs the write without confinement in danger-full-access mode", async () => {
    const h = harness({ policy: policyOf("danger-full-access") })
    await h.writer().write(request("/tmp/a.txt"))
    expect(h.confinements).toHaveLength(0)
    expect(h.spawns[0]?.argv).toEqual(writeFileArgv("/tmp/a.txt", undefined))
  })

  it("reports a denied write with the sandbox denial marker", async () => {
    const h = harness({ exitCode: 1, stderr: "mktemp: failed: Read-only file system" })
    await expect(h.writer().write(request())).rejects.toThrow(
      sandboxDenialMarker("workspace-write"),
    )
  })

  it("does not report a denial when the sandbox runner itself failed", async () => {
    const h = harness({
      exitCode: 1,
      stderr: "bwrap: setting up uid map: Permission denied\nRead-only file system",
    })
    await expect(h.writer().write(request())).rejects.toThrow(
      "the sandbox is not available on this host, so /w/a.txt was not written: bwrap: setting up uid map: Permission denied",
    )
  })

  it("reads runner failure rules only on their allowed exit codes", async () => {
    const runnerRules = [
      {
        allowedExitCodes: [125],
        fatalSignatures: ["landlock:"],
        informationalLines: ["landlock: partial enforcement"],
      },
    ]
    const failed = harness({
      exitCode: 125,
      stderr: "landlock: partial enforcement\nlandlock: cannot apply the policy",
      runnerRules,
      denialSignatures: [],
    })
    await expect(failed.writer().write(request())).rejects.toThrow(
      "the sandbox is not available on this host, so /w/a.txt was not written: landlock: cannot apply the policy",
    )
    const other = harness({
      exitCode: 1,
      stderr: "landlock: cannot apply the policy",
      runnerRules,
      denialSignatures: [],
    })
    await expect(other.writer().write(request())).rejects.toThrow(
      "writing /w/a.txt failed (exit 1): landlock: cannot apply the policy",
    )
  })

  it("ignores an informational line that is not a runner failure", async () => {
    const h = harness({
      exitCode: 125,
      stderr: "landlock: partial enforcement",
      runnerRules: [
        {
          allowedExitCodes: [125],
          fatalSignatures: ["landlock:"],
          informationalLines: ["landlock: partial enforcement"],
        },
      ],
      denialSignatures: [],
    })
    await expect(h.writer().write(request())).rejects.toThrow(
      "writing /w/a.txt failed (exit 125): landlock: partial enforcement",
    )
  })

  it("reports the exit status and stderr of a write that failed without confinement", async () => {
    const h = harness({ exitCode: 2, stderr: "cat: No space left on device" })
    await expect(h.writer(policyOf("danger-full-access")).write(request())).rejects.toThrow(
      "writing /w/a.txt failed (exit 2): cat: No space left on device",
    )
  })

  it("refuses when the sandbox cannot confine the write", async () => {
    const h = harness({ confineError: new Error("no sandbox backend is usable on this host") })
    await expect(h.writer().write(request())).rejects.toThrow(
      "the sandbox could not start the write, so /w/a.txt was not written: no sandbox backend is usable on this host",
    )
    expect(h.spawns).toHaveLength(0)
  })

  it("keeps the caller's abort when the sandbox refuses during cancellation", async () => {
    const controller = new AbortController()
    controller.abort(new Error("stop"))
    const h = harness({ confineError: new Error("no sandbox backend is usable on this host") })
    await expect(h.writer().write({ ...request(), signal: controller.signal })).rejects.toThrow(
      "stop",
    )
  })

  it("throws the caller's cancellation instead of a failure", async () => {
    const controller = new AbortController()
    const h = harness({ onSpawn: () => controller.abort(new Error("stop")) })
    await expect(h.writer().write({ ...request(), signal: controller.signal })).rejects.toThrow(
      "stop",
    )
    expect(h.spawns[0]?.signal?.aborted).toBe(true)
  })

  it("gives up after the deadline", async () => {
    const h = harness({ exitCode: 1, timeoutOnSpawn: true })
    await expect(h.writer().write(request())).rejects.toThrow("writing /w/a.txt timed out")
  })

  it("reports a process that could not start", async () => {
    const h = harness({ doneError: new Error("spawn sh ENOENT") })
    await expect(h.writer().write(request())).rejects.toThrow(
      "writing /w/a.txt failed: spawn sh ENOENT",
    )
  })

  it("names a runner that could not start as an unavailable sandbox", async () => {
    for (const code of ["ENOENT", "EACCES"]) {
      const program = "/nonexistent/bwrap"
      const h = harness({
        confinedArgv: [program, "--", ...writeFileArgv("/w/a.txt", undefined)],
        doneError: runnerError(code, program),
      })
      await expect(h.writer().write({ ...request(), cwd: process.cwd() })).rejects.toThrow(
        "the sandbox is not available on this host, so /w/a.txt was not written",
      )
    }
  })

  it("classifies the deadline when the process rejects after it", async () => {
    const h = harness({ deadlineAtSpawn: true, doneError: new Error("killed") })
    await expect(h.writer().write(request())).rejects.toThrow("writing /w/a.txt timed out")
  })

  it("classifies the deadline when spawning throws after it", async () => {
    const h = harness({ deadlineAtSpawn: true, spawnError: new Error("spawn sh EBUSY") })
    await expect(h.writer().write(request())).rejects.toThrow("writing /w/a.txt timed out")
  })

  it("keeps the caller's abort over the deadline when the process rejects", async () => {
    const controller = new AbortController()
    const h = harness({
      deadlineAtSpawn: true,
      onSpawn: () => controller.abort(new Error("stop")),
      doneError: new Error("killed"),
    })
    await expect(h.writer().write({ ...request(), signal: controller.signal })).rejects.toThrow(
      "stop",
    )
  })

  it("stops a process that gave no input stream without an unhandled rejection", async () => {
    const h = harness({ noStdin: true, doneError: new Error("spawn sh ENOENT") })
    const rejections: unknown[] = []
    const listener = (reason: unknown) => rejections.push(reason)
    process.on("unhandledRejection", listener)
    try {
      await expect(h.writer().write(request())).rejects.toThrow(
        "the write of /w/a.txt got no input stream",
      )
      await new Promise((resolve) => setTimeout(resolve, 0))
    } finally {
      process.off("unhandledRejection", listener)
    }
    expect(h.terminated()).toBe(true)
    expect(rejections).toEqual([])
  })

  it("is unavailable until the sandbox, the processes and a posix shell are there", async () => {
    const missing = createWorkspaceWriting({
      sandbox: () => undefined,
      processes: () => undefined,
      shell: () => "posix",
      policy: () => policyOf(),
      deadline: () => new AbortController().signal,
    })
    expect(missing.available()).toBe(false)
    await expect(missing.write(request())).rejects.toThrow(
      "this DeepSeek Harness has no file sandbox, so /w/a.txt was not written",
    )
  })

  it("is unavailable on a host without sh", async () => {
    const h = harness({ shell: "windows" })
    expect(h.writer().available()).toBe(false)
    await expect(h.writer().write(request())).rejects.toThrow(
      "this host has no sh, so /w/a.txt was not written",
    )
    expect(h.confinements).toHaveLength(0)
  })

  it("is unavailable until the shell of the host is known", () => {
    expect(harness({ shell: "unknown" }).writer().available()).toBe(false)
  })

  it("is available when the sandbox, the processes and a posix shell are there", () => {
    expect(harness().writer().available()).toBe(true)
  })
})

describe("the roots a confined Workspace write may touch", () => {
  it("refuses a path outside the workspace before it confines", async () => {
    const h = harness()
    await expect(h.writer().write(request("/tmp/a.txt"))).rejects.toThrow(
      "refusing to write /tmp/a.txt: in workspace-write mode the sandbox keeps files only inside /w, so the file would not be kept",
    )
    expect(h.confinements).toHaveLength(0)
    expect(h.spawns).toHaveLength(0)
  })

  it("refuses a path outside the workspace in read-only mode too", async () => {
    const h = harness({ policy: policyOf("read-only") })
    await expect(h.writer().write(request("/tmp/a.txt"))).rejects.toThrow("would not be kept")
  })

  it("allows an additional writable root", async () => {
    const policy = {
      mode: "workspace-write" as const,
      workspaceRoot: "/w",
      additionalWritableRoots: ["/t"],
    }
    const h = harness({ policy })
    await h.writer().write(request("/t/a.txt"))
    expect(h.confinements).toHaveLength(1)
  })

  it("compares canonical paths", async () => {
    const root = await mkdtemp(join(tmpdir(), "wsconn-roots-"))
    const link = `${root}-link`
    await symlink(root, link)
    try {
      const h = harness({ policy: { mode: "workspace-write", workspaceRoot: link } })
      await h.writer().write({ ...request(join(root, "a.txt")), cwd: root })
      expect(h.confinements).toHaveLength(1)
    } finally {
      await rm(link, { force: true })
      await rm(root, { recursive: true, force: true })
    }
  })
})
