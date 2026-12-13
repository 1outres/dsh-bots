import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { createProcessRunner } from "../../src/connector-proton/host/bridge/process"
import { executable } from "./support/tools"

const later = (work: () => void, ms: number) => {
  const timer = setTimeout(work, ms)
  return () => clearTimeout(timer)
}
const never = () => new AbortController().signal

let directory: string
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "proton-process-"))
})
afterEach(() => rmSync(directory, { recursive: true, force: true }))

describe("the process runner", () => {
  const runner = createProcessRunner({ later })

  it("runs a program with only the environment it is given", async () => {
    const program = executable(
      join(directory, "show"),
      "console.log(JSON.stringify(process.env))\n",
    )
    const result = await runner.run(
      {
        program,
        args: [],
        env: { GIVEN: "yes" },
        cwd: directory,
        timeoutMs: 5000,
        maxOutputBytes: 4096,
      },
      never(),
    )
    expect(result.exitCode).toBe(0)
    expect(JSON.parse(result.stdout)).toEqual({ GIVEN: "yes" })
  })

  it("runs a program in the directory it is given", async () => {
    const program = executable(join(directory, "where"), "console.log(process.cwd())\n")
    const home = join(directory, "home")
    mkdirSync(home)
    const result = await runner.run(
      { program, args: [], env: {}, cwd: home, timeoutMs: 5000, maxOutputBytes: 4096 },
      never(),
    )
    expect(result.stdout.trim()).toBe(home)
  })

  it("does not start a program when the signal is already aborted", async () => {
    const marker = join(directory, "started")
    const program = executable(
      join(directory, "mark"),
      `require("node:fs").writeFileSync(${JSON.stringify(marker)}, "x")\nsetTimeout(() => {}, 10000)\n`,
    )
    const stopped = new AbortController()
    stopped.abort()
    const result = await runner.run(
      { program, args: [], env: {}, cwd: directory, timeoutMs: 5000, maxOutputBytes: 10 },
      stopped.signal,
    )
    expect(result.startProblem).toBe("the command was stopped before it started")
    expect(existsSync(marker)).toBe(false)
  })

  it("launches with exactly the arguments, environment and directory it is given", async () => {
    const out = join(directory, "launch.json")
    const program = executable(
      join(directory, "record"),
      `require("node:fs").writeFileSync(${JSON.stringify(out)}, JSON.stringify({ args: process.argv.slice(2), env: process.env, cwd: process.cwd() }))\n`,
    )
    const home = join(directory, "home2")
    mkdirSync(home)
    const launched = runner.launch({
      program,
      args: ["--grpc", "--no-window", "--parent-pid", "7"],
      env: { PATH: "/usr/bin", HOME: home },
      cwd: home,
    })
    await launched.exited
    expect(JSON.parse(readFileSync(out, "utf8"))).toEqual({
      args: ["--grpc", "--no-window", "--parent-pid", "7"],
      env: { PATH: "/usr/bin", HOME: home },
      cwd: home,
    })
  })

  it("passes arguments without a shell", async () => {
    const program = executable(
      join(directory, "args"),
      'for (const a of process.argv.slice(2)) console.log("[" + a + "]")\n',
    )
    const result = await runner.run(
      {
        program,
        args: ["a b", "$HOME", ";ls"],
        env: {},
        cwd: directory,
        timeoutMs: 5000,
        maxOutputBytes: 4096,
      },
      never(),
    )
    expect(result.stdout).toBe("[a b]\n[$HOME]\n[;ls]\n")
  })

  it("stops a program that runs too long", async () => {
    const program = executable(join(directory, "slow"), "setTimeout(() => {}, 10000)\n")
    const result = await runner.run(
      { program, args: [], env: {}, cwd: directory, timeoutMs: 100, maxOutputBytes: 4096 },
      never(),
    )
    expect(result.timedOut).toBe(true)
  })

  it("keeps only the start of a long output", async () => {
    const program = executable(
      join(directory, "long"),
      'process.stdout.write("y".repeat(100000))\n',
    )
    const result = await runner.run(
      { program, args: [], env: {}, cwd: directory, timeoutMs: 5000, maxOutputBytes: 10 },
      never(),
    )
    expect(result.stdout.length).toBeLessThanOrEqual(10)
  })

  it("says when the program cannot start", async () => {
    const result = await runner.run(
      {
        program: join(directory, "missing"),
        args: [],
        env: {},
        cwd: directory,
        timeoutMs: 5000,
        maxOutputBytes: 10,
      },
      never(),
    )
    expect(result.startProblem).toMatch(/ENOENT/)
    expect(result.exitCode).toBeNull()
  })

  it("launches a long running program and stops it", async () => {
    const program = executable(
      join(directory, "serve"),
      'process.on("SIGTERM", () => process.exit(3))\nsetInterval(() => {}, 50)\n',
    )
    const launched = runner.launch({ program, args: [], env: {}, cwd: directory })
    await new Promise((resolve) => setTimeout(resolve, 300))
    launched.stop()
    expect(await launched.exited).toEqual({ code: 3, signal: null })
  })

  it("kills a launched program that does not stop", async () => {
    const program = executable(
      join(directory, "stubborn"),
      'process.on("SIGTERM", () => {})\nsetInterval(() => {}, 50)\n',
    )
    const launched = createProcessRunner({ later, killAfterMs: 200 }).launch({
      program,
      cwd: directory,
      args: [],
      env: {},
    })
    await new Promise((resolve) => setTimeout(resolve, 300))
    launched.stop()
    expect((await launched.exited).signal).toBe("SIGKILL")
  })
})
