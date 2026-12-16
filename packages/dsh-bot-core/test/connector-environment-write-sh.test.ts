import { spawn } from "node:child_process"
import { mkdtemp, readFile, rm, stat } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { writeFileArgv } from "../src/host/connectors/environment"

function run(
  argv: readonly string[],
  data: Uint8Array,
): Promise<{ readonly code: number | null; readonly stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(argv[0] as string, argv.slice(1), {
      stdio: ["pipe", "ignore", "pipe"],
    })
    let stderr = ""
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString()
    })
    child.on("error", reject)
    child.on("close", (code) => resolve({ code, stderr }))
    child.stdin.end(data)
  })
}

describe("the connector environment write script, run locally", () => {
  let root = ""
  afterEach(async () => {
    if (root !== "") await rm(root, { recursive: true, force: true })
  })

  it("creates the parent directories and writes the bytes through a temporary file and a rename", async () => {
    root = await mkdtemp(join(tmpdir(), "connector-env-write-"))
    const data = new Uint8Array([0, 255, 10, 13, 0x1b, 7])
    const path = join(root, "deep", "er", "a b.bin")
    const result = await run(writeFileArgv(path, 0o644), data)
    expect(result).toEqual({ code: 0, stderr: "" })
    expect(new Uint8Array(await readFile(path))).toEqual(data)
    expect((await stat(path)).mode & 0o777).toBe(0o644)
  })
})
