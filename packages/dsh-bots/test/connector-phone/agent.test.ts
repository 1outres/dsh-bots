import { spawnSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { PHONE_TIMEOUT_MS } from "../../src/connector-phone/host/device/protocol"

const at = (path: string) => fileURLToPath(new URL(path, import.meta.url))
const directories = [
  "../../rows/connector-phone/agent",
  "../../rows/android-device/agent",
  "../android-device/agent",
].map(at)

describe("the phone agent on the Host", () => {
  it("passes test_phone.py", () => {
    const run = spawnSync(
      "python3",
      ["-I", "-B", at("./agent/test_phone.py"), directories.join(":")],
      { encoding: "utf8" },
    )
    expect(run.error).toBeUndefined()
    expect(run.status, run.stderr).toBe(0)
  })

  it("ends a call before the Host stops waiting for it", () => {
    const source = ["service", "guard"]
      .map((name) =>
        readFileSync(at(`../../rows/connector-phone/agent/dsh_phone_agent/${name}.py`), "utf8"),
      )
      .join("\n")
    const budgets = Object.fromEntries(
      [...source.matchAll(/^ {4,8}"(\w+)": (\d+),$/gm)].map(([, method, s]) => [method, Number(s)]),
    )
    expect(Object.keys(budgets).sort()).toEqual(Object.keys(PHONE_TIMEOUT_MS).sort())
    for (const [method, timeoutMs] of Object.entries(PHONE_TIMEOUT_MS)) {
      expect(timeoutMs).toBeGreaterThanOrEqual((budgets[method] ?? Infinity) * 1000 + 15_000)
    }
  })
})
