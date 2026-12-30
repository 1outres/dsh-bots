import { spawnSync } from "node:child_process"
import { readdirSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"

const tests = fileURLToPath(new URL("./agent/", import.meta.url))
const directories = [
  "../../rows/connector-android/vm/agent",
  "../../rows/android-device/agent",
  "../android-device/agent",
].map((path) => fileURLToPath(new URL(path, import.meta.url)))
const files = readdirSync(tests).filter((name) => /^test_.*\.py$/.test(name))

describe("the Android agent in the VM", () => {
  it.each(files)("passes %s", (file) => {
    const run = spawnSync("python3", ["-I", "-B", `${tests}${file}`, directories.join(":")], {
      encoding: "utf8",
    })
    expect(run.error).toBeUndefined()
    expect(run.status, run.stderr).toBe(0)
  })
})
