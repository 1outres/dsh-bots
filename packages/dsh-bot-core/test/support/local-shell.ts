import { spawn } from "node:child_process"
import type { ShellSubprocess } from "../../src/host/shell-process"

export const localShellSubprocess: ShellSubprocess = {
  spawn(spec) {
    const child = spawn(spec.argv[0] as string, spec.argv.slice(1), {
      cwd: spec.cwd,
      stdio: [spec.stdio.stdin === "pipe" ? "pipe" : "ignore", "pipe", "pipe"],
      signal: spec.signal,
      detached: true,
    })
    let stdout = ""
    let stderr = ""
    child.stdout?.on("data", (chunk: Buffer) => {
      stdout += chunk.toString()
    })
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString()
    })
    return {
      stdin: child.stdin ?? undefined,
      collected: {
        stdout: { readFrom: () => ({ text: stdout }) },
        stderr: { readFrom: () => ({ text: stderr }) },
      },
      done: new Promise((resolve) =>
        child.on("close", (exitCode, signal) => resolve({ exitCode, signal })),
      ),
      terminate: () => {
        if (child.pid === undefined) return
        try {
          process.kill(-child.pid, "SIGKILL")
        } catch {
          child.kill()
        }
      },
    }
  },
}
