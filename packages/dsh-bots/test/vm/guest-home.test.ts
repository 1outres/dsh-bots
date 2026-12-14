import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import {
  digestScript,
  digestsOf,
  driftOf,
  restoreHomeScript,
  savedHomeDirOf,
  saveHomeScript,
  stampOf,
} from "../../src/vm/host/guest-home"

const homes: string[] = []

afterEach(() => {
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true })
})

function homeWith(files: Record<string, string>): string {
  const home = mkdtempSync(join(tmpdir(), "dsh-home-"))
  homes.push(home)
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(home, path, ".."), { recursive: true })
    writeFileSync(join(home, path), content)
  }
  return home
}

const run = (home: string, script: string) =>
  execFileSync("bash", ["-c", script], { env: { ...process.env, HOME: home }, stdio: "pipe" })

describe("guest home folder", () => {
  it("names the saved folder by the time, inside the workspace", () => {
    const stamp = stampOf(Date.parse("2026-12-14T01:02:03.456Z"))
    expect(stamp).toBe("20261214T010203Z")
    expect(savedHomeDirOf("/home/bot/workspace", stamp)).toBe(
      "/home/bot/workspace/.dsh-vm-migrate/20261214T010203Z",
    )
  })

  it("saves the home without the workspace, .ssh, .cache and lost+found, and puts it back over a new home", () => {
    const old = homeWith({
      ".bashrc": "old rc",
      ".local/share/dsh-desktop/chrome/Cookies": "cookies",
      "notes.txt": "mine",
      "workspace/AGENTS.md": "agents",
      ".ssh/authorized_keys": "old key",
      ".cache/big": "cache",
      "lost+found/x": "x",
    })
    const workspace = join(old, "workspace")
    const dir = savedHomeDirOf(workspace, "20261214T000000Z")
    run(old, saveHomeScript(dir, workspace))
    const listed = execFileSync("tar", ["-tf", join(dir, "home.tar")])
      .toString()
      .split("\n")
    expect(listed).toContain("./.bashrc")
    expect(listed).toContain("./.local/share/dsh-desktop/chrome/Cookies")
    expect(listed.some((name) => /^\.\/(workspace|\.ssh|\.cache|lost\+found)\b/.test(name))).toBe(
      false,
    )
    expect(existsSync(join(dir, "home.tar.part"))).toBe(false)

    rmSync(join(old, ".bashrc"))
    rmSync(join(old, "notes.txt"))
    rmSync(join(old, ".local"), { recursive: true })
    writeFileSync(join(old, ".bashrc"), "new rc")
    writeFileSync(join(old, ".ssh", "authorized_keys"), "new key")
    run(old, restoreHomeScript(dir, workspace))
    expect(readFileSync(join(old, ".bashrc"), "utf8")).toBe("old rc")
    expect(readFileSync(join(old, "notes.txt"), "utf8")).toBe("mine")
    expect(readFileSync(join(old, ".local/share/dsh-desktop/chrome/Cookies"), "utf8")).toBe(
      "cookies",
    )
    expect(readFileSync(join(old, ".ssh", "authorized_keys"), "utf8")).toBe("new key")
    expect(readFileSync(join(old, "workspace", "AGENTS.md"), "utf8")).toBe("agents")
    expect(existsSync(join(workspace, ".dsh-vm-migrate"))).toBe(false)
  })

  it("also leaves out a workspace configured at another place in the home", () => {
    const home = homeWith({ "data/w/file": "w", ".profile": "p" })
    const workspace = join(home, "data", "w")
    const dir = mkdtempSync(join(tmpdir(), "dsh-saved-"))
    homes.push(dir)
    run(home, saveHomeScript(dir, workspace))
    const listed = execFileSync("tar", ["-tf", join(dir, "home.tar")]).toString()
    expect(listed).toContain("./.profile")
    expect(listed).not.toContain("./data/w/file")
  })

  it("fails to put back a saved home that is missing, and keeps the folder", () => {
    const home = homeWith({ "workspace/.dsh-vm-migrate/x/other": "o" })
    const workspace = join(home, "workspace")
    const dir = join(workspace, ".dsh-vm-migrate", "x")
    expect(() => run(home, restoreHomeScript(dir, workspace))).toThrow()
    expect(existsSync(join(dir, "other"))).toBe(true)
  })

  it("reads sha256sum output and names what differs or is missing", () => {
    expect(digestScript(["/opt/a.js", "/opt/b c.js"])).toBe(
      "sha256sum -- '/opt/a.js' '/opt/b c.js'",
    )
    const found = digestsOf(`${"a".repeat(64)}  /opt/a.js\n${"c".repeat(64)} */opt/b c.js\nnoise\n`)
    expect(
      driftOf(
        [
          { path: "/opt/a.js", sha256: "a".repeat(64) },
          { path: "/opt/b c.js", sha256: "b".repeat(64) },
          { path: "/opt/d.js", sha256: "d".repeat(64) },
        ],
        found,
      ),
    ).toEqual([`/opt/b c.js differs from sha256 ${"b".repeat(64)}`, "/opt/d.js is missing"])
  })
})
