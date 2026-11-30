import { readFile } from "node:fs/promises"
import { join } from "node:path"
import type { ProcessEnvironment, ProcessRunner } from "./process"

export interface AgentDeps {
  readonly runner: ProcessRunner
  readonly gpgconf: string
  readonly environment: ProcessEnvironment
  readonly cwd: string
}

export interface PassStoreDeps extends AgentDeps {
  readonly gpg: string
  readonly pass: string
}

const KEY_USER = "dsh-bots Proton Mail Bridge <bridge@localhost>"
const TIMEOUT_MS = 60_000
const MAX_OUTPUT = 64 * 1024

function firstFingerprint(colons: string): string | undefined {
  for (const line of colons.split("\n")) {
    const fields = line.split(":")
    if (fields[0] === "fpr" && /^[0-9A-F]{40}$/i.test(fields[9] ?? "")) return fields[9]
  }
  return undefined
}

const brief = (text: string) => text.trim().split("\n").slice(-3).join(" ").slice(0, 300)

export async function stopAgent(deps: AgentDeps, signal: AbortSignal): Promise<void> {
  const result = await deps.runner.run(
    {
      program: deps.gpgconf,
      args: ["--kill", "gpg-agent"],
      env: deps.environment,
      cwd: deps.cwd,
      timeoutMs: TIMEOUT_MS,
      maxOutputBytes: MAX_OUTPUT,
    },
    signal,
  )
  if (result.exitCode !== 0) {
    const reason =
      result.startProblem ?? (result.timedOut ? "it took too long" : brief(result.stderr))
    throw new Error(`gpgconf --kill gpg-agent failed: ${reason}`)
  }
}

export async function preparePassStore(deps: PassStoreDeps, signal: AbortSignal): Promise<void> {
  const run = async (what: string, program: string, args: readonly string[]) => {
    const result = await deps.runner.run(
      {
        program,
        args,
        env: deps.environment,
        cwd: deps.cwd,
        timeoutMs: TIMEOUT_MS,
        maxOutputBytes: MAX_OUTPUT,
      },
      signal,
    )
    if (result.exitCode !== 0) {
      const reason =
        result.startProblem ?? (result.timedOut ? "it took too long" : brief(result.stderr))
      throw new Error(`${what} failed: ${reason}`)
    }
    return result.stdout
  }
  const listKeys = () =>
    run("gpg --list-secret-keys", deps.gpg, ["--batch", "--with-colons", "--list-secret-keys"])
  let fingerprint = firstFingerprint(await listKeys())
  if (fingerprint === undefined) {
    await run("gpg --quick-gen-key", deps.gpg, [
      "--batch",
      "--pinentry-mode",
      "loopback",
      "--passphrase",
      "",
      "--quick-gen-key",
      KEY_USER,
      "default",
      "default",
      "never",
    ])
    fingerprint = firstFingerprint(await listKeys())
    if (fingerprint === undefined) throw new Error("gpg made no key for the pass store")
  }
  const store = deps.environment.PASSWORD_STORE_DIR
  if (store === undefined) throw new Error("the Bridge environment has no PASSWORD_STORE_DIR")
  if (!(await initialized(store, fingerprint))) {
    await run("pass init", deps.pass, ["init", fingerprint])
  }
  await stopAgent(deps, signal)
}

async function initialized(store: string, fingerprint: string): Promise<boolean> {
  try {
    return (await readFile(join(store, ".gpg-id"), "utf8")).trim() === fingerprint
  } catch {
    return false
  }
}
