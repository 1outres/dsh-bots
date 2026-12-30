import { type ChildProcess, execFile, spawn } from "node:child_process"
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

const SCRIPT = fileURLToPath(
  new URL("../../rows/connector-android/vm/bin/emulator-stop", import.meta.url),
)

let root: string
let emulator: ChildProcess

function script(path: string, body: string) {
  writeFileSync(path, `#!/bin/sh\n${body}\n`)
  chmodSync(path, 0o755)
}

function stop(adb: { readonly reboot: string; readonly kill: string }, ended = false) {
  script(
    join(root, "sdk/platform-tools/adb"),
    `echo "$*" >>"$ROOT/calls"\ncase "$*" in *"reboot -p") ${adb.reboot} ;; *"emu kill") ${adb.kill} ;; esac`,
  )
  return new Promise<{ readonly code: number; readonly calls: readonly string[] }>((resolve) => {
    execFile(
      "sh",
      [SCRIPT],
      {
        env: {
          PATH: `${join(root, "bin")}:${process.env.PATH}`,
          ROOT: root,
          ANDROID_SDK_ROOT: join(root, "sdk"),
          ...(ended ? {} : { MAINPID: String(emulator.pid) }),
        },
      },
      (error) => {
        const calls = existsSync(join(root, "calls"))
          ? readFileSync(join(root, "calls"), "utf8").trim().split("\n")
          : []
        resolve({ code: error === null ? 0 : Number(error.code), calls })
      },
    )
  })
}

const POWER_OFF = "-s emulator-5554 shell reboot -p"
const KILL = "-s emulator-5554 emu kill"
const END = 'kill "$MAINPID"'

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "emulator-stop-"))
  mkdirSync(join(root, "bin"))
  mkdirSync(join(root, "sdk/platform-tools"), { recursive: true })
  script(join(root, "bin/sleep"), "exit 0")
  emulator = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" })
})

afterEach(() => {
  emulator.kill("SIGKILL")
  rmSync(root, { recursive: true, force: true })
})

describe("emulator-stop", () => {
  it("powers Android off and is done when the emulator ends by that", async () => {
    expect(await stop({ reboot: END, kill: "exit 1" })).toEqual({ code: 0, calls: [POWER_OFF] })
  })

  it("ends the emulator when Android does not answer, as while it boots", async () => {
    expect(await stop({ reboot: "exit 1", kill: END })).toEqual({
      code: 0,
      calls: [POWER_OFF, KILL],
    })
  })

  it("ends the emulator when it stays after Android was powered off", async () => {
    expect(await stop({ reboot: "exit 0", kill: END })).toEqual({
      code: 0,
      calls: [POWER_OFF, KILL],
    })
  })

  it("has nothing to do after the emulator ended by itself, as when Android powers off", async () => {
    expect(await stop({ reboot: "exit 1", kill: "exit 1" }, true)).toEqual({ code: 0, calls: [] })
  })

  it("fails at once when neither works, so that systemd ends the emulator", async () => {
    expect(await stop({ reboot: "exit 1", kill: "exit 1" })).toEqual({
      code: 1,
      calls: [POWER_OFF, KILL],
    })
  })
})
