import { spawn } from "node:child_process"
import { once } from "node:events"
import { mkdir, mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { writeFileArgv } from "../src/host/workspace-connectors/write"

function run(
  argv: readonly string[],
  cwd: string,
  data: Uint8Array,
): Promise<{ readonly code: number | null; readonly stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(argv[0] as string, argv.slice(1), {
      cwd,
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

const bytes = (...values: number[]) => new Uint8Array(values)

const modeOf = async (path: string) => (await stat(path)).mode & 0o777

const leftovers = async (directory: string) =>
  (await readdir(directory)).filter((name) => name.startsWith(".dsh-connector"))

const fifo = async (path: string) => {
  const child = spawn("mkfifo", [path])
  const [code] = (await once(child, "close")) as [number]
  if (code !== 0) throw new Error(`mkfifo failed with ${code}`)
}

describe("the Workspace write script, run locally", () => {
  let root = ""
  afterEach(async () => {
    if (root !== "") await rm(root, { recursive: true, force: true })
  })

  it("writes the bytes through a temporary file and a rename", async () => {
    root = await mkdtemp(join(tmpdir(), "wsconn-write-"))
    const data = bytes(0, 255, 10, 13, 0x1b, 7)
    const path = join(root, "a b.bin")
    const result = await run(writeFileArgv(path, 0o644), root, data)
    expect(result).toEqual({ code: 0, stderr: "" })
    expect(new Uint8Array(await readFile(path))).toEqual(data)
    expect(await modeOf(path)).toBe(0o644)
  })

  it("gives a new file the owner-only mode when the caller gives none", async () => {
    root = await mkdtemp(join(tmpdir(), "wsconn-write-"))
    const path = join(root, "new.txt")
    expect((await run(writeFileArgv(path, undefined), root, bytes(1))).code).toBe(0)
    expect(await modeOf(path)).toBe(0o600)
  })

  it("keeps the mode of an existing file when the caller gives none", async () => {
    root = await mkdtemp(join(tmpdir(), "wsconn-write-"))
    const path = join(root, "note.txt")
    expect((await run(writeFileArgv(path, 0o755), root, bytes(1))).code).toBe(0)
    expect((await run(writeFileArgv(path, undefined), root, bytes(2, 3))).code).toBe(0)
    expect(new Uint8Array(await readFile(path))).toEqual(bytes(2, 3))
    expect(await modeOf(path)).toBe(0o755)
  })

  it("keeps the owner-only mode of an existing file", async () => {
    root = await mkdtemp(join(tmpdir(), "wsconn-write-"))
    const path = join(root, "note.txt")
    expect((await run(writeFileArgv(path, 0o600), root, bytes(1))).code).toBe(0)
    expect((await run(writeFileArgv(path, undefined), root, bytes(2))).code).toBe(0)
    expect(await modeOf(path)).toBe(0o600)
  })

  it("applies the caller's mode to an existing file", async () => {
    root = await mkdtemp(join(tmpdir(), "wsconn-write-"))
    const path = join(root, "note.txt")
    expect((await run(writeFileArgv(path, 0o755), root, bytes(1))).code).toBe(0)
    expect((await run(writeFileArgv(path, 0o600), root, bytes(2))).code).toBe(0)
    expect(await modeOf(path)).toBe(0o600)
  })

  it("creates the parent directories", async () => {
    root = await mkdtemp(join(tmpdir(), "wsconn-write-"))
    const path = join(root, "deep", "er", "file.txt")
    expect((await run(writeFileArgv(path, 0o644), root, bytes(9))).code).toBe(0)
    expect(new Uint8Array(await readFile(path))).toEqual(bytes(9))
  })

  it("writes file names with spaces, quotes, dashes, newlines and shell characters", async () => {
    root = await mkdtemp(join(tmpdir(), "wsconn-write-"))
    const names = [
      "with space.txt",
      "single'quote.txt",
      'double"quote.txt',
      "-leading-dash.txt",
      "--two-dashes.txt",
      "new\nline.txt",
      "日本語 の 名前.txt",
      "semi;colon & star* [x].txt",
      "back\\slash.txt",
      "dollar $(touch injected).txt",
    ]
    for (const [index, name] of names.entries()) {
      const path = join(root, name)
      const result = await run(writeFileArgv(path, undefined), root, bytes(index))
      expect(result, name).toEqual({ code: 0, stderr: "" })
      expect(new Uint8Array(await readFile(path)), name).toEqual(bytes(index))
    }
  })

  it("refuses a directory target and leaves no temporary file", async () => {
    root = await mkdtemp(join(tmpdir(), "wsconn-write-"))
    const target = join(root, "taken")
    await mkdir(target)
    const result = await run(writeFileArgv(target, 0o644), root, bytes(1))
    expect(result.code).not.toBe(0)
    expect(result.stderr).toContain("not a regular file")
    expect(await leftovers(root)).toEqual([])
    expect((await stat(target)).isDirectory()).toBe(true)
  })

  it("refuses a fifo target and leaves no temporary file", async () => {
    root = await mkdtemp(join(tmpdir(), "wsconn-write-"))
    const target = join(root, "pipe")
    await fifo(target)
    const result = await run(writeFileArgv(target, 0o644), root, bytes(1))
    expect(result.code).not.toBe(0)
    expect(result.stderr).toContain("not a regular file")
    expect(await leftovers(root)).toEqual([])
    expect((await stat(target)).isFIFO()).toBe(true)
  })

  it("removes the temporary file when the write fails after it was made", async () => {
    root = await mkdtemp(join(tmpdir(), "wsconn-write-"))
    const path = join(root, "note.txt")
    const argv = writeFileArgv(path, 0o644)
    argv[5] = "999"
    const result = await run(argv, root, bytes(1))
    expect(result.code).not.toBe(0)
    expect(await leftovers(root)).toEqual([])
    await expect(readFile(path)).rejects.toThrow()
  })
})
