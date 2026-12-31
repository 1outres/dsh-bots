import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { afterEach, describe, expect, it } from "vitest"
import { createPhoneClient } from "../../src/connector-phone/host/device/client"
import { createPhoneAgents } from "../../src/connector-phone/host/device/service"
import { startProcess } from "../../src/connector-phone/node/process"
import { VAULT_KIT } from "../connector-android/support"

const signal = () => new AbortController().signal
const NETWORK = {
  airplane: false,
  wifi: true,
  ssid: "bot-1",
  mobile_data: false,
  saved: ["bot-1"],
  sim: "none",
}
const READY = {
  connection: "ready",
  model: "A001T",
  android: "16",
  android_id: "0123456789abcdef",
  mark: null,
  battery: 83,
  network: NETWORK,
}
const answering = (answer: unknown) => createPhoneClient({ call: async () => answer }, "phone")

describe("what the phone agent answers", () => {
  it("is read as an inspection", async () => {
    expect(await answering(READY).inspect(signal())).toEqual({
      connection: "ready",
      model: "A001T",
      android: "16",
      androidId: "0123456789abcdef",
      mark: null,
      battery: 83,
      network: {
        airplane: false,
        wifi: true,
        ssid: "bot-1",
        mobileData: false,
        saved: ["bot-1"],
        sim: "none",
      },
    })
    expect(await answering({ connection: "absent" }).inspect(signal())).toEqual({
      connection: "absent",
    })
  })

  it("is read as the phone's path and what its owner forbids", async () => {
    const path = { mac: "3c:b0:ed:00:00:41", addresses: ["10.241.2.10"], gateway: "10.241.2.1" }
    expect(await answering(path).path(signal())).toEqual(path)
    expect(await answering({ mac: null, addresses: [], gateway: null }).path(signal())).toEqual({
      mac: null,
      addresses: [],
      gateway: null,
    })
    await expect(answering({ ...path, mac: "x" }).path(signal())).rejects.toThrow()
    const forbidden = ["no_config_wifi"]
    expect(await answering({ restrictions: forbidden }).restrictions(signal())).toEqual(forbidden)
    await expect(answering({}).restrictions(signal())).rejects.toThrow()
  })

  it("is refused when it is not what was asked for", async () => {
    for (const answer of [
      null,
      { connection: "fine" },
      { connection: "ready" },
      { ...READY, android_id: "zz" },
      { ...READY, battery: 101 },
      { ...READY, network: { ...NETWORK, wifi: "yes" } },
      { ...READY, network: { ...NETWORK, sim: "maybe" } },
    ]) {
      await expect(answering(answer).inspect(signal())).rejects.toThrow(/phone agent/)
    }
    await expect(answering({ mark: "other" }).mark("abcd", signal())).rejects.toThrow(/mark/)
  })
})

describe("the phone agents", () => {
  const cleanups: (() => void)[] = []
  afterEach(() => {
    for (const cleanup of cleanups.splice(0)) cleanup()
  })

  function agents() {
    const directory = mkdtempSync(join(tmpdir(), "dsh-phone-"))
    const adb = join(directory, "adb")
    writeFileSync(
      adb,
      '#!/bin/sh\n[ "$1 $2 $3" = "-s S1 get-state" ] && { echo "error: device \'S1\' not found" >&2; exit 1; }\n' +
        'echo "unexpected $*" >&2; exit 9\n',
    )
    chmodSync(adb, 0o755)
    const service = createPhoneAgents({
      start: startProcess,
      python: "python3",
      adb,
      script: fileURLToPath(new URL("../../rows/connector-phone/agent/run.py", import.meta.url)),
      helper: fileURLToPath(new URL("../../rows/android-device/helper", import.meta.url)),
      env: { PATH: process.env.PATH ?? "" },
      deadline: (ms) => AbortSignal.timeout(ms),
      vaultKit: VAULT_KIT,
    })
    cleanups.push(
      () => rmSync(directory, { recursive: true, force: true }),
      () => service.close(),
    )
    return service
  }

  it("ask adb for the phone of their own serial, in a process without a port", async () => {
    const service = agents()
    const first = service.of("p1", "S1", "operate")
    expect(await first.device.inspect(signal())).toEqual({ connection: "absent" })
    expect(service.of("p1", "S1", "operate").epoch).toBe(first.epoch)
    await expect(first.device.tree({} as never, signal())).rejects.toThrow()
  })

  it("start again after a process ended, as another connection", async () => {
    const service = agents()
    const first = service.of("p1", "S1", "operate")
    await first.device.inspect(signal())
    first.stop()
    await expect(first.device.inspect(signal())).rejects.toThrow(/not reachable/)
    const second = service.of("p1", "S1", "operate")
    expect(second.epoch).not.toBe(first.epoch)
    expect(await second.device.inspect(signal())).toEqual({ connection: "absent" })
  })

  it("have a process of their own for control, and a new one for another serial", async () => {
    const service = agents()
    const operate = service.of("p1", "S1", "operate")
    const control = service.of("p1", "S1", "control")
    expect(control.epoch).not.toBe(operate.epoch)
    operate.stop()
    expect(await control.device.inspect(signal())).toEqual({ connection: "absent" })
    const moved = service.of("p1", "S2", "control")
    expect(moved.epoch).not.toBe(control.epoch)
    await expect(control.device.inspect(signal())).rejects.toThrow(/not reachable/)
  })

  it("say which program is missing", async () => {
    const service = createPhoneAgents({
      start: startProcess,
      python: "/nonexistent/python3",
      adb: "adb",
      script: "run.py",
      helper: "helper",
      env: {},
      deadline: (ms) => AbortSignal.timeout(ms),
      vaultKit: VAULT_KIT,
    })
    cleanups.push(() => service.close())
    await expect(service.of("p1", "S1", "operate").device.inspect(signal())).rejects.toThrow(
      /\/nonexistent\/python3/,
    )
  })
})
