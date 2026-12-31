import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"

const at = (path: string) => fileURLToPath(new URL(path, import.meta.url))

describe("the exit gateway's program", () => {
  it("passes test_gateway.py", () => {
    const run = spawnSync(
      "python3",
      ["-I", "-B", at("./agent/test_gateway.py"), at("../../../rows/vm/exit/agent")],
      { encoding: "utf8" },
    )
    expect(run.error).toBeUndefined()
    expect(run.status, run.stderr).toBe(0)
  })
})
