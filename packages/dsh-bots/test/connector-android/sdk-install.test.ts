import { spawn, spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

const SCRIPT = fileURLToPath(
  new URL("../../rows/connector-android/vm/bin/sdk-install", import.meta.url),
)
const URL_ = "https://dl.google.com/android/repository/x.zip"
const ARCHIVE = "the archive"
const SHA1 = createHash("sha1").update(ARCHIVE).digest("hex")

let root: string
let sdk: string

function command(name: string, body: string) {
  const path = join(root, "bin", name)
  writeFileSync(path, `#!/bin/sh\nset -eu\n${body}\n`)
  chmodSync(path, 0o755)
}

function install(sha1 = SHA1, top = "x86_64") {
  return spawnSync("sh", [SCRIPT, sdk, URL_, sha1, top, "images/x86_64"], {
    encoding: "utf8",
    env: { ...process.env, PATH: `${join(root, "bin")}:${process.env.PATH}`, ROOT: root },
  })
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "sdk-install-"))
  sdk = join(root, "sdk")
  mkdirSync(join(root, "bin"))
  command(
    "curl",
    `printf '%s ' "$@" >"$ROOT/curl-arguments"\nwhile [ "$1" != -o ]; do shift; done\nprintf '%s' '${ARCHIVE}' >"$2"`,
  )
  command("unzip", 'mkdir -p "$4/x86_64"\necho new >"$4/x86_64/system.img"')
})

afterEach(() => rmSync(root, { recursive: true, force: true }))

describe("sdk-install", () => {
  it("replaces the earlier version with the pinned archive and marks it", () => {
    mkdirSync(join(sdk, "images", "x86_64"), { recursive: true })
    writeFileSync(join(sdk, "images", "x86_64", "old.img"), "")
    const run = install()
    expect(run.status, run.stderr).toBe(0)
    expect(readdirSync(join(sdk, "images", "x86_64")).sort()).toEqual([".dsh-sha1", "system.img"])
    expect(readFileSync(join(sdk, "images", "x86_64", ".dsh-sha1"), "utf8")).toBe(`${SHA1}\n`)
    expect(existsSync(join(sdk, ".work"))).toBe(false)
    expect(readFileSync(join(root, "curl-arguments"), "utf8")).toContain("--proto =https")
  })

  it("refuses another archive and an unexpected layout, keeping what was there", () => {
    mkdirSync(join(sdk, "images", "x86_64"), { recursive: true })
    writeFileSync(join(sdk, "images", "x86_64", "old.img"), "")
    for (const [run, reason] of [
      [install("0".repeat(40)), /pinned sha1/],
      [install(SHA1, "arm64"), /has no arm64\//],
    ] as const) {
      expect(run.status).toBe(1)
      expect(run.stderr).toMatch(reason)
      expect(readdirSync(join(sdk, "images", "x86_64"))).toEqual(["old.img"])
      expect(existsSync(join(sdk, ".work"))).toBe(false)
    }
  })

  it("runs one at a time and downloads nothing that a run before it installed", async () => {
    command(
      "curl",
      `echo run >>"$ROOT/downloads"\nmkdir "$ROOT/busy"\nsleep 0.5\nrmdir "$ROOT/busy"\nwhile [ "$1" != -o ]; do shift; done\nprintf '%s' '${ARCHIVE}' >"$2"`,
    )
    const codes = await Promise.all(
      [1, 2, 3].map(
        () =>
          new Promise((resolve) => {
            spawn("sh", [SCRIPT, sdk, URL_, SHA1, "x86_64", "images/x86_64"], {
              stdio: "ignore",
              env: { ...process.env, PATH: `${join(root, "bin")}:${process.env.PATH}`, ROOT: root },
            }).on("close", resolve)
          }),
      ),
    )
    expect(codes).toEqual([0, 0, 0])
    expect(readFileSync(join(root, "downloads"), "utf8")).toBe("run\n")
    expect(readdirSync(join(sdk, "images", "x86_64")).sort()).toEqual([".dsh-sha1", "system.img"])
  })
})
