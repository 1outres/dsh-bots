import { describe, expect, it } from "vitest"
import type { LegacyRow } from "../../src/ui/profile/legacy-rows"
import { type PatchWriter, upgradeLegacyRows } from "../../src/ui/profile/upgrade"

const PATCH = "/home/me/.dsh/profiles/web/cordis.patch.yml"
const OLD = `# mine
- id: bot-vm
  name: "@1outres/dsh-bot-vm"
  config:
    rootDiskGiB: 24
- id: bot-discord
  name: "@1outres/dsh-bot-discord"
  disabled: true
`
const NOW = Date.parse("2026-12-14T09:08:07.000Z")
const BACKUP = `${PATCH}.bak-20261214T090807Z`

function fakes(text: string | undefined, reconcile: () => Promise<void> = async () => {}) {
  const files = new Map<string, string>(text === undefined ? [] : [[PATCH, text]])
  const steps: string[] = []
  const copied: LegacyRow[] = []
  const logs: { level: string; message: string }[] = []
  const writer: PatchWriter = {
    patchPath: PATCH,
    read: async (path) => files.get(path),
    async write(path, content) {
      steps.push(`write ${path}`)
      files.set(path, content)
    },
    async exclusive(run) {
      steps.push("lock")
      try {
        await run()
      } finally {
        steps.push("unlock")
      }
    },
    async reconcile() {
      steps.push("reconcile")
      await reconcile()
    },
  }
  const deps = {
    writer: async () => writer,
    editor: {
      async copy(row: LegacyRow) {
        copied.push(row)
        return true
      },
    },
    read: async (path: string) => files.get(path),
    patchPath: PATCH,
    now: () => NOW,
    info: (message: string) => logs.push({ level: "info", message }),
    warn: (message: string) => logs.push({ level: "warn", message }),
  }
  return { files, steps, copied, logs, deps }
}

describe("upgrading the rows of an older dsh-bots in the profile", () => {
  it("saves the file, writes the renamed rows and reconciles, all under the lock", async () => {
    const f = fakes(OLD)
    const outcome = await upgradeLegacyRows(f.deps)
    expect(outcome).toMatchObject({ kind: "renamed", backup: BACKUP })
    expect(f.steps).toEqual(["lock", `write ${BACKUP}`, `write ${PATCH}`, "reconcile", "unlock"])
    expect(f.files.get(BACKUP)).toBe(OLD)
    expect(f.files.get(PATCH)).toContain('name: "@loutres/dsh-bots/vm"')
    expect(f.files.get(PATCH)).toContain("disabled: true")
    expect(f.files.get(PATCH)).toContain("# mine")
    expect(f.copied).toEqual([])
    expect(f.logs).toEqual([
      {
        level: "info",
        message: expect.stringContaining(
          `bot-vm: @1outres/dsh-bot-vm -> @loutres/dsh-bots/vm; bot-discord: @1outres/dsh-bot-discord -> @loutres/dsh-bots/discord); the file before the change is ${BACKUP}`,
        ),
      },
    ])
  })

  it("touches nothing when the profile has no old rows or no patch", async () => {
    for (const text of [undefined, `- id: bot-vm\n  name: "@loutres/dsh-bots/vm"\n`]) {
      const f = fakes(text)
      expect(await upgradeLegacyRows(f.deps)).toEqual({ kind: "none" })
      expect(f.steps).toEqual(["lock", "unlock"])
      expect(f.logs).toEqual([])
    }
  })

  it("puts the file back when DSH rejects the renamed rows, then copies their settings and warns", async () => {
    let calls = 0
    const f = fakes(OLD, async () => {
      calls++
      if (calls === 1) throw new Error("bot-vm did not start")
    })
    const outcome = await upgradeLegacyRows(f.deps)
    expect(f.files.get(PATCH)).toBe(OLD)
    expect(f.files.get(BACKUP)).toBe(OLD)
    expect(f.steps).toEqual([
      "lock",
      `write ${BACKUP}`,
      `write ${PATCH}`,
      "reconcile",
      `write ${PATCH}`,
      "reconcile",
      "unlock",
    ])
    expect(outcome).toMatchObject({ kind: "copied", reason: "bot-vm did not start" })
    expect(f.copied.map((row) => [row.id, row.to, row.config])).toEqual([
      ["bot-vm", "@loutres/dsh-bots/vm", { rootDiskGiB: 24 }],
    ])
    expect(f.logs).toHaveLength(1)
    expect(f.logs[0]?.level).toBe("warn")
    expect(f.logs[0]?.message).toContain("Remove these old rows from the file yourself")
  })

  it("copies the settings when DSH's own patch tools cannot be loaded", async () => {
    const f = fakes(OLD)
    const outcome = await upgradeLegacyRows({
      ...f.deps,
      writer: async () => {
        throw new Error("Cannot find module '@deepseek-ai/dsh-app-boot'")
      },
    })
    expect(outcome).toMatchObject({ kind: "copied" })
    expect(f.files.get(PATCH)).toBe(OLD)
    expect(f.copied.map((row) => row.id)).toEqual(["bot-vm"])
  })
})

describe("turning off the new connector rows of an older profile", () => {
  it("writes the disabled rows once and leaves the old row in place", async () => {
    const old = `- id: bot-connector-proton
  disabled: true
`
    const f = fakes(old)
    const outcome = await upgradeLegacyRows(f.deps)
    expect(outcome).toMatchObject({
      kind: "disabled",
      backup: BACKUP,
      disabled: [
        { from: "bot-connector-proton", to: ["connector-proton-provider", "connector-proton"] },
      ],
    })
    expect(f.steps).toEqual(["lock", `write ${BACKUP}`, `write ${PATCH}`, "reconcile", "unlock"])
    expect(f.files.get(BACKUP)).toBe(old)
    expect(f.files.get(PATCH)).toContain("connector-proton-provider")
    expect(f.files.get(PATCH)).toContain("disabled: true")
    expect(f.files.get(PATCH)).toContain("bot-connector-proton")
    expect(await upgradeLegacyRows(f.deps)).toEqual({ kind: "none" })
  })
})
