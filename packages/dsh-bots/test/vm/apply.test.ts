import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Context, Service } from "@deepseek-ai/cordis"
import type { BotEnvironment } from "@loutres/dsh-bot-core"
import { describe, expect, it } from "vitest"
import * as vm from "../../src/vm/index"
import { fakeRecords } from "./exit/support-records"

class FakeBot extends Service {
  registered: BotEnvironment[] = []
  constructor(ctx: Context) {
    super(ctx, "bot")
  }
  exitRecords() {
    return fakeRecords().records
  }
  registerEnvironment(environment: BotEnvironment) {
    this.registered.push(environment)
    return () => {
      this.registered = this.registered.filter((entry) => entry !== environment)
    }
  }
}

describe("@loutres/dsh-bots/vm", () => {
  it("registers the incus-vm environment while the row is active", async () => {
    const root = new Context()
    await root.plugin(FakeBot)
    const bot = root.get("bot") as FakeBot
    const stateDir = mkdtempSync(join(tmpdir(), "bot-vm-state-"))
    const fiber = root.plugin(vm, vm.Config({ stateDir } as never))
    await fiber
    expect(bot.registered.map((environment) => environment.id)).toEqual(["incus-vm"])
    expect(bot.registered[0]?.workspace).toBe("/home/bot/workspace")
    expect(bot.registered[0]?.exits?.support()).toMatchObject({ kind: "unavailable" })
    const rows = bot.registered[0]?.rows({ id: "abc", name: "A", toolExecution: "native" }) ?? []
    expect(rows[0]?.config).toMatchObject({
      host: "dsh-bot-abc",
      workspace: "/home/bot/workspace",
      helper: "/opt/dsh-ssh-helper/node_modules/@deepseek-ai/dsh-ssh/lib/helper.js",
      helperHash: vm.HELPER_SHA256,
    })
    const ptc = bot.registered[0]?.rows({ id: "abc", name: "A", toolExecution: "ptc" }) ?? []
    expect(ptc.find((row) => row.id === "env-ptc-runtime")?.config).toMatchObject({
      timeoutMs: vm.PTC_TIMEOUT_MS,
      maxTimeoutMs: vm.PTC_MAX_TIMEOUT_MS,
    })
    expect([vm.PTC_TIMEOUT_MS, vm.PTC_MAX_TIMEOUT_MS]).toEqual([600_000, 3_600_000])
    expect(ptc[0]?.config).toMatchObject({
      launch: {
        bootstrapPath:
          "/opt/dsh-ptc-runtime/node_modules/@deepseek-ai/dsh-ptc-runtime-node/lib/process.js",
        bootstrapHash: vm.PTC_BOOTSTRAP_SHA256,
      },
    })
    await fiber.dispose()
    expect(bot.registered).toEqual([])
    rmSync(stateDir, { recursive: true, force: true })
  })

  it("stores a new random owner once", () => {
    const base = mkdtempSync(join(tmpdir(), "owner-"))
    try {
      const state = join(base, "state")
      const owner = vm.ownerOf(state)
      expect(owner).toMatch(/^[0-9a-f]{32}$/)
      expect(readFileSync(join(state, "owner"), "utf8")).toBe(`${owner}\n`)
      expect(statSync(join(state, "owner")).mode & 0o777).toBe(0o600)
      expect(vm.ownerOf(state)).toBe(owner)
    } finally {
      rmSync(base, { recursive: true, force: true })
    }
  })

  it("keeps the owner of an earlier version: the hash of the real state directory", () => {
    const base = mkdtempSync(join(tmpdir(), "owner-"))
    try {
      mkdirSync(join(base, "real", "state", "bots"), { recursive: true })
      symlinkSync(join(base, "real"), join(base, "link"))
      const earlier = vm.earlierOwnerOf(join(base, "real", "state"))
      expect(earlier).toMatch(/^[0-9a-f]{16}$/)
      expect(vm.ownerOf(join(base, "link", "state"))).toBe(earlier)
      expect(readFileSync(join(base, "real", "state", "owner"), "utf8")).toBe(`${earlier}\n`)
    } finally {
      rmSync(base, { recursive: true, force: true })
    }
  })

  it("refuses an owner file it cannot read as an id", () => {
    const base = mkdtempSync(join(tmpdir(), "owner-"))
    try {
      writeFileSync(join(base, "owner"), "not hex\n")
      expect(() => vm.ownerOf(base)).toThrow("owner file")
    } finally {
      rmSync(base, { recursive: true, force: true })
    }
  })

  it("expands ~ and proxies SSH through its own guest-proxy.js on this Node to its relay", () => {
    const settings = vm.settingsOf(vm.Config({} as never), "0".repeat(16))
    expect(settings.stateDir.endsWith("/.dsh/bots-vm")).toBe(true)
    expect(settings.stateDir.startsWith("/")).toBe(true)
    expect(settings.guestProxy.node).toBe(process.execPath)
    expect(settings.guestProxy.script.endsWith("/guest-proxy.js")).toBe(true)
    expect(settings.guestProxy.socket).toBe(`${settings.stateDir}/run/guest.sock`)
    expect(settings.guestRipgrep).toBe("/usr/bin/rg")
    expect(settings.programImages).toBe("/home/bot/.cache/dsh-bots/program-images")
  })

  it("uses the dsh-bots project and a 16 GiB root disk, sharing nothing from the Host", () => {
    const config = vm.Config({} as never)
    const settings = vm.settingsOf(config, "0".repeat(16))
    expect(config.incusProject).toBe("dsh-bots")
    expect(settings.rootDiskGiB).toBe(16)
    expect(settings).not.toHaveProperty("hostRoot")
  })
})
