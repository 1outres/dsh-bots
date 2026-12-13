import { type ChildProcess, execFileSync, spawn } from "node:child_process"
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { lockHolder } from "../../src/connector-proton/host/bridge/lock-holder"
import { createProcessRunner } from "../../src/connector-proton/host/bridge/process"
import { testLater } from "./support/distribution"

const python = execFileSync("python3", ["-c", "import sys; print(sys.executable)"])
  .toString()
  .trim()
const HOLD =
  "import fcntl, sys, time\nf = open(sys.argv[1], 'w')\nfcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)\nprint('held', flush=True)\ntime.sleep(60)\n"

let root: string
let children: ChildProcess[]
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "pbl-"))
  children = []
})
afterEach(() => {
  for (const child of children) child.kill("SIGKILL")
  rmSync(root, { recursive: true, force: true })
})

async function hold(program: string, lock: string): Promise<ChildProcess> {
  const child = spawn(program, ["-c", HOLD, lock], { stdio: ["ignore", "pipe", "inherit"] })
  children.push(child)
  await new Promise<void>((resolve) => child.stdout?.once("data", () => resolve()))
  return child
}

const binaries = () => join(root, "bridge")

describe("the holder of Bridge's lock", () => {
  it("is nobody without a lock file, or when nobody holds the lock", async () => {
    const lock = join(root, "bridge-v3.lock")
    expect(await lockHolder(lock, binaries())).toBeUndefined()
    writeFileSync(lock, "12345")
    expect(await lockHolder(lock, binaries())).toBeUndefined()
  })

  it("is ours when the process that holds it runs a bridge we installed", async () => {
    const lock = join(root, "bridge-v3.lock")
    mkdirSync(join(binaries(), "9.9.9"), { recursive: true })
    const ours = join(binaries(), "9.9.9", "bridge")
    copyFileSync(python, ours)
    const child = await hold(ours, lock)
    expect(await lockHolder(lock, binaries())).toEqual({ pid: child.pid, ours: true })
  })

  it("is another program when the holder runs anything else", async () => {
    const lock = join(root, "bridge-v3.lock")
    const child = await hold(python, lock)
    expect(await lockHolder(lock, binaries())).toEqual({ pid: child.pid, ours: false })
  })
})

describe("stopping a process by its pid", () => {
  it("sends SIGTERM, then SIGKILL when the process does not stop", async () => {
    const child = spawn(
      process.execPath,
      ["-e", "process.on('SIGTERM', () => {}); setInterval(() => {}, 50); console.log('up')"],
      {
        stdio: ["ignore", "pipe", "inherit"],
      },
    )
    children.push(child)
    await new Promise<void>((resolve) => child.stdout?.once("data", () => resolve()))
    const exited = new Promise<string | null>((resolve) =>
      child.on("exit", (_code, signal) => resolve(signal)),
    )
    await createProcessRunner({ later: testLater, killAfterMs: 200 }).terminate(child.pid ?? 0)
    expect(await exited).toBe("SIGKILL")
  })

  it("is done at once for a process that is gone", async () => {
    await createProcessRunner({ later: testLater }).terminate(2 ** 22 + 12345)
  })
})
