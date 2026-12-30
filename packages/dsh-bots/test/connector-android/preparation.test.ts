import type { BotEnvironmentCommand } from "@loutres/dsh-bot-core/capabilities"
import type { ConnectorSettingValues } from "@loutres/dsh-connectors/contract"
import { describe, expect, it } from "vitest"
import { SDK_ARCHIVES } from "../../src/connector-android/host/emulator/release"
import { ANDROID_PACKAGES } from "../../src/connector-android/host/vm/packages"
import { createAndroidPreparation } from "../../src/connector-android/host/vm/preparation"
import { readAndroidSources } from "../../src/connector-android/index"
import { answeringProcess, contextOf, recordingEnvironment, VAULT_KIT } from "./support"

const SOURCES = await readAndroidSources()
const DATA = "/home/bot/workspace/.dsh-android"
const KEY = `${DATA}/home/.android/adbkey`
const lineOf = (command: BotEnvironmentCommand) => command.argv.join(" ")
const sourceOf = (path: string) =>
  new TextDecoder().decode(SOURCES.find((source) => source.path === path)?.data)
const STATUS = JSON.stringify({ jsonrpc: "2.0", id: 1, result: { state: "stopped" } })

interface Machine {
  readonly kvm?: boolean
  readonly packages?: string
  readonly sdk?: boolean
  readonly avd?: boolean
  readonly runScript?: string
  readonly accel?: number
  readonly installed?: boolean
  readonly key?: boolean
}

function vm(machine: Machine = {}) {
  const ready = {
    kvm: true,
    sdk: true,
    avd: true,
    accel: 0,
    installed: true,
    key: true,
    ...machine,
  }
  const missing = (present: boolean) => ({ exitCode: present ? 0 : 1 })
  return recordingEnvironment(
    (command) => {
      const line = lineOf(command)
      if (line.startsWith("sh -c id -u")) return { stdoutText: "1001\nbot\n/home/bot\n" }
      if (line === "test -c /dev/kvm") return missing(ready.kvm)
      if (line.startsWith("dpkg-query"))
        return {
          stdoutText:
            ready.packages ?? ANDROID_PACKAGES.map((name) => `${name} installed`).join("\n"),
        }
      if (line.startsWith("cat -- /opt/dsh-android/sdk/")) {
        const archive = SDK_ARCHIVES.find((item) => line.includes(`/${item.directory}/`))
        return ready.sdk ? { stdoutText: `${archive?.sha1}\n` } : { exitCode: 1 }
      }
      if (line === `test -e ${DATA}/avd/bot.avd/config.ini`) return missing(ready.avd)
      if (line === `test -e ${KEY}`) return missing(ready.key)
      if (line === "test -e /etc/systemd/user/dsh-android-agent.service")
        return missing(ready.installed)
      if (line === "cat -- /usr/local/lib/dsh-android/emulator-run")
        return { stdoutText: ready.runScript ?? sourceOf("bin/emulator-run") }
      if (line === "cat -- /usr/local/lib/dsh-android/emulator-stop")
        return { stdoutText: sourceOf("bin/emulator-stop") }
      if (line === "cat -- /etc/systemd/user/dsh-android-emulator.service")
        return { stdoutText: sourceOf("systemd/dsh-android-emulator.service") }
      if (line.endsWith("-accel-check"))
        return { exitCode: ready.accel, stdoutText: "accel:\n8\nno permission\naccel\n" }
      return {}
    },
    () => answeringProcess(STATUS),
  )
}

const preparation = createAndroidPreparation({
  sources: SOURCES,
  deadline: (ms) => AbortSignal.timeout(ms),
  vaultKit: VAULT_KIT,
})

async function prepare(machine: ReturnType<typeof vm>, accept = true) {
  const steps: string[] = []
  await preparation.prepare(
    contextOf(machine.environment, { accept_sdk_license: accept }),
    (step) => steps.push(step),
  )
  return { steps, lines: machine.commands.map(lineOf) }
}

const downloads = (lines: readonly string[]) => lines.filter((line) => line.includes("sdk-install"))

describe("what must hold before anything is downloaded", () => {
  it("refuses without the owner's agreement to the SDK license, and touches nothing", async () => {
    const refused: ConnectorSettingValues[] = [{ accept_sdk_license: false }, {}]
    for (const settings of refused) {
      const machine = vm({ sdk: false, installed: false })
      await expect(
        preparation.prepare(contextOf(machine.environment, settings), () => {}),
      ).rejects.toThrow(/Android SDK license.*developer\.android\.com\/studio\/terms/)
      expect(machine.commands.map(lineOf)).toEqual([
        "test -e /etc/systemd/user/dsh-android-agent.service",
      ])
      expect(machine.files.size).toBe(0)
    }
  })

  it("stops what already runs when the agreement is taken back, and keeps the data", async () => {
    const machine = vm()
    await expect(prepare(machine, false)).rejects.toThrow(/Android SDK license/)
    const lines = machine.commands.map(lineOf)
    expect(lines.slice(-2)).toEqual([
      "systemctl --user stop dsh-android-emulator.service",
      "systemctl --user disable --now dsh-android-agent.service",
    ])
    expect(lines.some((line) => /\brm\b|sudo/.test(line))).toBe(false)
  })

  it("refuses a VM without /dev/kvm, before it installs or downloads anything", async () => {
    const machine = vm({ kvm: false, sdk: false })
    await expect(prepare(machine)).rejects.toThrow(/no \/dev\/kvm.*nested virtualization/)
    expect(machine.commands.map(lineOf)).toEqual([
      expect.stringMatching(/^sh -c id -u/),
      "test -c /dev/kvm",
    ])
    expect(machine.files.size).toBe(0)
  })

  it("fails when the emulator cannot use KVM", async () => {
    await expect(prepare(vm({ accel: 8 }))).rejects.toThrow(/cannot use KVM.*no permission/s)
  })
})

describe("the first preparation", () => {
  it("installs the packages, the pinned SDK and a new device, and starts only the agent", async () => {
    const machine = vm({ sdk: false, avd: false, packages: "", runScript: "" })
    const { lines, steps } = await prepare(machine)
    expect(lines.some((line) => line.includes("apt-get") && line.includes("libpulse0"))).toBe(true)
    expect(downloads(lines).filter((line) => !line.includes("sh -c"))).toEqual(
      SDK_ARCHIVES.map(
        (archive) =>
          `sudo -n /usr/local/lib/dsh-android/sdk-install /opt/dsh-android/sdk ${archive.url} ${archive.sha1} ${archive.top} ${archive.directory}`,
      ),
    )
    expect(machine.files.get(`${DATA}/avd/bot.ini`)).toContain(`path=${DATA}/avd/bot.avd\n`)
    const config = machine.files.get(`${DATA}/avd/bot.avd/config.ini.part`)
    expect(config).toContain(
      "image.sysdir.1=system-images/android-36/google_apis_playstore/x86_64/\n",
    )
    expect(lines).toContain(
      `mv -- ${DATA}/avd/bot.avd/config.ini.part ${DATA}/avd/bot.avd/config.ini`,
    )
    expect(lines).toContain("systemctl --user enable dsh-android-agent.service")
    expect(lines).toContain("systemctl --user restart dsh-android-agent.service")
    expect(lines.filter((line) => /(start|enable).*dsh-android-emulator/.test(line))).toEqual([])
    expect(steps).toEqual([
      "reading the bot's account",
      "installing the Android agent and services",
      "checking packages",
      `installing packages (${ANDROID_PACKAGES.length} missing)`,
      ...SDK_ARCHIVES.map((archive) => `downloading the ${archive.name}`),
      "creating the Android device",
      "checking hardware acceleration",
      "starting the Android agent",
    ])
  })

  it("gives the bot's user /dev/kvm by a udev rule, not by a group its session would need", async () => {
    const machine = vm()
    const { lines } = await prepare(machine)
    expect([...machine.files.values()]).toContain('KERNEL=="kvm", OWNER="bot"\n')
    expect(lines).toContain("sudo -n udevadm trigger --name-match=kvm --settle")
    expect(lines.some((line) => line.includes("usermod"))).toBe(false)
  })
})

describe("what the emulator expects around the SDK and the device", () => {
  it("has an adb key in a private folder before anything starts", async () => {
    const { lines } = await prepare(vm({ key: false, avd: false }))
    const folder = lines.indexOf(`mkdir -p -m 0700 -- ${DATA}/home/.android`)
    const key = lines.indexOf(`/opt/dsh-android/sdk/platform-tools/adb keygen ${KEY}`)
    expect(folder).toBeGreaterThan(0)
    expect(key).toBeGreaterThan(folder)
    expect(key).toBeLessThan(lines.indexOf("systemctl --user restart dsh-android-agent.service"))
  })

  it("refuses a device whose adb key is gone, since a new key would never be accepted", async () => {
    const machine = vm({ key: false })
    await expect(prepare(machine)).rejects.toThrow(
      `the Android device in ${DATA}/avd has lost its adb key ${KEY}`,
    )
    const lines = machine.commands.map(lineOf)
    expect(lines.filter((line) => /keygen|sudo|\brm\b|sdk-install/.test(line))).toEqual([])
    expect(machine.files.size).toBe(0)
  })

  it("keeps the adb key it has", async () => {
    const { lines } = await prepare(vm())
    expect(lines.filter((line) => line.includes("keygen"))).toEqual([])
  })

  it("has a platforms folder in the SDK, also in one installed before", async () => {
    for (const sdk of [true, false]) {
      const { lines } = await prepare(vm({ sdk }))
      const made = lines.indexOf("sudo -n install -d -m 0755 /opt/dsh-android/sdk/platforms")
      expect(made).toBeGreaterThan(0)
      expect(made).toBeLessThan(lines.findIndex((line) => line.endsWith("-accel-check")))
    }
  })
})

describe("a later preparation", () => {
  it("downloads nothing, keeps the device and leaves a running emulator alone", async () => {
    const machine = vm()
    const { lines } = await prepare(machine)
    expect(downloads(lines).filter((line) => !line.includes("sh -c"))).toEqual([])
    expect(lines.some((line) => line.includes("apt-get"))).toBe(false)
    expect([...machine.files.keys()].filter((path) => path.startsWith(DATA))).toEqual([])
    expect(lines.filter((line) => line.includes("stop dsh-android-emulator"))).toEqual([])
  })

  it("stops the emulator before it replaces what it runs", async () => {
    for (const machine of [vm({ runScript: "old" }), vm({ sdk: false })]) {
      const { lines } = await prepare(machine)
      const stop = lines.indexOf("systemctl --user stop dsh-android-emulator.service")
      expect(stop).toBeGreaterThan(0)
      const replaced = lines.findIndex((line) => line.startsWith("sudo -n sh -c set -eu"))
      const downloaded = lines.findIndex((line) => line.includes("dsh-android/sdk-install /opt"))
      expect(stop).toBeLessThan(downloaded < 0 ? replaced : downloaded)
    }
  })
})

describe("a device made anew, as after its old one was moved away", () => {
  it("stops the emulator that still runs the old one before it makes a key and a device", async () => {
    const { lines } = await prepare(vm({ key: false, avd: false }))
    const stop = lines.indexOf("systemctl --user stop dsh-android-emulator.service")
    expect(stop).toBeGreaterThan(0)
    expect(stop).toBeLessThan(lines.findIndex((line) => line.includes("adb keygen")))
    expect(stop).toBeLessThan(lines.findIndex((line) => line.includes("config.ini.part")))
  })
})

describe("turning the connector off", () => {
  it("stops the emulator, then the agent, and removes nothing", async () => {
    const machine = vm()
    await preparation.unprepare?.(contextOf(machine.environment))
    const lines = machine.commands.map(lineOf)
    expect(lines.slice(-2)).toEqual([
      "systemctl --user stop dsh-android-emulator.service",
      "systemctl --user disable --now dsh-android-agent.service",
    ])
    expect(lines.some((line) => /\brm\b|sudo/.test(line))).toBe(false)
  })

  it("has nothing to stop when the preparation never installed the services", async () => {
    const machine = vm({ installed: false })
    await preparation.unprepare?.(contextOf(machine.environment))
    expect(machine.commands.map(lineOf).some((line) => line.startsWith("systemctl"))).toBe(false)
  })
})
