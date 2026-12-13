import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Context } from "@deepseek-ai/cordis"
import type { Bot } from "@loutres/dsh-bot-core"
import { afterEach, describe, expect, it } from "vitest"
import { fakeBridgeProgram, PROTO_PATH } from "../../../../dev/fake-proton-bridge/index.js"
import { createDownload } from "../../src/connector-proton/host/bridge/download"
import { LOADER, pathExists } from "../../src/connector-proton/host/bridge/host-check"
import { bridgeLayout } from "../../src/connector-proton/host/bridge/layout"
import { mountProton } from "../../src/connector-proton/host/proton/plugin"
import {
  createProtonRuntime,
  type ProtonRuntime,
} from "../../src/connector-proton/host/proton/runtime"
import { until } from "./support/bridge"
import {
  type DownloadServer,
  downloadServer,
  loopbackHttp,
  publishBridge,
  testLater,
  testSigner,
} from "./support/distribution"
import { fakeKeychainTools } from "./support/tools"

const fakeBot = (log: string[]) =>
  ({
    registerConnectionProvider: () => () => void log.push("provider gone"),
    registerConnector: () => () => void log.push("connector gone"),
  }) as unknown as Bot

const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

let root: string | undefined
let server: DownloadServer | undefined
afterEach(async () => {
  await server?.close()
  if (root !== undefined) rmSync(root, { recursive: true, force: true })
  root = undefined
  server = undefined
})

async function realRuntime(): Promise<{ runtime: ProtonRuntime; dataDirectory: string }> {
  root = mkdtempSync(join(tmpdir(), "pbu-"))
  server = await downloadServer()
  const signer = await testSigner()
  const program = new TextEncoder().encode(fakeBridgeProgram({ version: "9.9.9" }))
  const { release } = await publishBridge(server, signer, program)
  const tools = fakeKeychainTools(join(root, "tools"))
  const dataDirectory = join(root, "data")
  const runtime = createProtonRuntime({
    dataDirectory,
    release,
    protoPath: PROTO_PATH,
    host: { path: tools.directory },
    parentPid: process.pid,
    uid: process.getuid?.() ?? 0,
    platform: "linux",
    arch: "x64",
    download: createDownload({
      allowed: loopbackHttp,
      later: testLater,
      connectMs: 5000,
      idleMs: 5000,
    }),
    exists: async (path) => path === LOADER || pathExists(path),
    later: testLater,
    now: Date.now,
    newId: () => `id-${Math.random().toString(36).slice(2)}`,
    warn: () => {},
    answerMs: 5000,
  })
  return { runtime, dataDirectory }
}

describe("unloading the Proton plugin", () => {
  it("waits until Bridge has stopped and its gpg-agent was stopped", async () => {
    const { runtime, dataDirectory } = await realRuntime()
    const log: string[] = []
    const ctx = new Context()
    const fiber = ctx.plugin({
      name: "proton-under-test",
      apply: (inner: Context) =>
        mountProton(inner, {
          bot: fakeBot(log),
          runtime,
          now: Date.now,
          newId: () => "x",
          warn: () => {},
        }),
    })
    await fiber
    await until(() => runtime.provider.readiness.read().state === "ready", 1500)
    const layout = bridgeLayout(dataDirectory, {})
    const { pid } = JSON.parse(readFileSync(join(layout.settings, "fake-admin.json"), "utf8")) as {
      pid: number
    }
    const calls = join(layout.gnupg, "gpgconf-calls")
    const kills = () =>
      existsSync(calls)
        ? readFileSync(calls, "utf8")
            .split("\n")
            .filter((line) => line === "--kill gpg-agent").length
        : 0
    const before = kills()
    await fiber.dispose()
    expect(kills()).toBe(before + 1)
    expect(alive(pid)).toBe(false)
    expect(log).toEqual(expect.arrayContaining(["provider gone", "connector gone"]))
  }, 30_000)

  it("logs a stop that fails and still finishes unloading", async () => {
    const warnings: string[] = []
    const runtime = {
      provider: {},
      start: () => {},
      stop: async () => {
        throw new Error("Bridge did not answer")
      },
    } as unknown as ProtonRuntime
    const ctx = new Context()
    const fiber = ctx.plugin({
      name: "proton-failing-stop",
      apply: (inner: Context) =>
        mountProton(inner, {
          bot: fakeBot([]),
          runtime,
          now: Date.now,
          newId: () => "x",
          warn: (message) => void warnings.push(message),
        }),
    })
    await fiber
    await expect(fiber.dispose()).resolves.not.toThrow()
    expect(warnings).toEqual([
      "bot-connector-proton: could not stop Proton Mail Bridge: Bridge did not answer",
    ])
  })
})
