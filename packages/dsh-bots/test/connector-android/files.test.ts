import { createHash } from "node:crypto"
import { describe, expect, it } from "vitest"
import { CLIPBOARD_LIMITS, METHOD_TIMEOUT_MS, TYPED_TEXT_LIMITS } from "../../src/android-device"
import { avdConfig, BOT_PROFILE } from "../../src/connector-android/host/emulator/profile"
import { SDK_ARCHIVES } from "../../src/connector-android/host/emulator/release"
import { installedFiles, placementOf } from "../../src/connector-android/host/vm/files"
import { ANDROID_PACKAGES } from "../../src/connector-android/host/vm/packages"
import { readAndroidSources } from "../../src/connector-android/index"

const USER = { uid: 1001, name: "bot", home: "/home/bot" }
const sources = await readAndroidSources()
const files = new Map(
  installedFiles(sources, USER, "/home/bot/workspace").map((file) => [file.target, file]),
)
const textOf = (target: string) => new TextDecoder().decode(files.get(target)?.data)

describe("the files put into the bot's environment", () => {
  it("has a place for every file of vm/ and refuses any other", () => {
    expect(sources.length).toBeGreaterThan(10)
    for (const source of sources) expect(() => placementOf(source.path)).not.toThrow()
    expect(() => placementOf("notes.txt")).toThrow(/no place/)
  })

  it("puts the agent, the scripts and the units where the units expect them", () => {
    expect(files.get("/usr/local/lib/dsh-android/agent/run.py")?.mode).toBe(0o644)
    expect(files.has("/usr/local/lib/dsh-android/agent/dsh_android_device/service.py")).toBe(true)
    expect(files.has("/usr/local/lib/dsh-android/agent/dsh_android_device/watch.py")).toBe(true)
    expect(ANDROID_PACKAGES).not.toContain("python3-pil")
    const helper = "/usr/local/lib/dsh-android/helper"
    expect(files.get(`${helper}/dsh-android-helper.jar`)?.mode).toBe(0o644)
    const jar = files.get(`${helper}/dsh-android-helper.jar`)?.data ?? new Uint8Array()
    expect(JSON.parse(textOf(`${helper}/helper.json`))).toEqual({
      jar: "dsh-android-helper.jar",
      sha256: createHash("sha256").update(jar).digest("hex"),
    })
    expect(textOf("/etc/systemd/user/dsh-android-agent.service")).toContain(`--helper ${helper}\n`)
    for (const script of ["emulator-run", "emulator-stop", "sdk-install"]) {
      expect(files.get(`/usr/local/lib/dsh-android/${script}`)?.mode).toBe(0o755)
    }
  })

  it("keeps the device and its keys on the workspace volume, the SDK outside it", () => {
    expect(textOf("/etc/dsh-android/android.env")).toBe(
      [
        'HOME="/home/bot/workspace/.dsh-android/home"',
        'ANDROID_AVD_HOME="/home/bot/workspace/.dsh-android/avd"',
        'ANDROID_SDK_ROOT="/opt/dsh-android/sdk"',
        "",
      ].join("\n"),
    )
    expect(() => installedFiles(sources, USER, '/home/bot/a"b')).toThrow(/workspace/)
  })

  it("runs the emulator with KVM only, and never at boot", () => {
    const run = textOf("/usr/local/lib/dsh-android/emulator-run")
    expect(run).toContain("-accel on")
    expect(run).toContain("-no-window")
    expect(run).toContain("-no-metrics")
    const unit = textOf("/etc/systemd/user/dsh-android-emulator.service")
    expect(unit).not.toContain("[Install]")
    expect(unit).toContain("Restart=no")
    expect(unit).toContain("\nAfter=dsh-android-agent.service\n")
    expect(unit).toContain("StandardOutput=truncate:%t/dsh-android-agent/emulator.log")
    const agent = textOf("/etc/systemd/user/dsh-android-agent.service")
    expect(agent).toContain("WantedBy=default.target")
    expect(agent).toContain("RuntimeDirectoryPreserve=restart")
    expect(agent).toContain("--emulator-log %t/dsh-android-agent/emulator.log")
  })
})

describe("the limits of typed text", () => {
  it("are the same in the agent and in the Host", () => {
    const limits = new TextDecoder().decode(
      sources.find((source) => source.path === "agent/dsh_android_device/limits.py")?.data,
    )
    expect(limits).toContain(`\nMAX_TYPED_CHARS = ${TYPED_TEXT_LIMITS.characters}\n`)
    expect(limits).toContain(`\nMAX_LINE_BREAKS = ${TYPED_TEXT_LIMITS.lineBreaks}\n`)
    expect(limits).toContain(`\nMAX_KEYED_CHARS = ${TYPED_TEXT_LIMITS.keyed}\n`)
    expect(limits).toContain(`\nMAX_CLIPBOARD_READ = ${CLIPBOARD_LIMITS.read}\n`)
    expect(limits).toContain(`\nMAX_CLIPBOARD_CHARS = ${CLIPBOARD_LIMITS.set}\n`)
  })
})

describe("the time of a call", () => {
  it("is over in the agent before the Host stops waiting for it", () => {
    const limits = new TextDecoder().decode(
      sources.find((source) => source.path === "agent/dsh_android_device/limits.py")?.data,
    )
    const budgets = Object.fromEntries(
      [...limits.matchAll(/^ {4}"(\w+)": (\d+),$/gm)].map(([, method, s]) => [method, Number(s)]),
    )
    expect(Object.keys(budgets).sort()).toEqual(Object.keys(METHOD_TIMEOUT_MS).sort())
    for (const [method, timeoutMs] of Object.entries(METHOD_TIMEOUT_MS)) {
      expect(timeoutMs).toBeGreaterThanOrEqual((budgets[method] ?? Infinity) * 1000 + 15_000)
    }
  })
})

describe("the pinned release", () => {
  it("names stable archives by https with their sha1", () => {
    expect(SDK_ARCHIVES.map((archive) => archive.directory)).toEqual([
      "platform-tools",
      "emulator",
      "system-images/android-36/google_apis_playstore/x86_64",
    ])
    for (const archive of SDK_ARCHIVES) {
      expect(archive.url).toMatch(/^https:\/\/dl\.google\.com\/android\/repository\/.+\.zip$/)
      expect(archive.sha1).toMatch(/^[0-9a-f]{40}$/)
    }
  })

  it("becomes the device's configuration with the profile", () => {
    const config = avdConfig(BOT_PROFILE)
    for (const line of [
      "PlayStore.enabled=true",
      "tag.id=google_apis_playstore",
      "hw.lcd.width=1080",
      "hw.lcd.height=2400",
      "hw.ramSize=2560",
      "disk.dataPartition.size=8G",
    ]) {
      expect(config.split("\n")).toContain(line)
    }
  })
})
