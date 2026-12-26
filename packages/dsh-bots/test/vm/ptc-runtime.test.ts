import { createHash } from "node:crypto"
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { Context, Service } from "@deepseek-ai/cordis"
import type { PtcRuntime } from "@deepseek-ai/dsh-ptc-runtime"
import type { SandboxProvider } from "@deepseek-ai/dsh-sandbox"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import {
  HELPER_SHA256,
  PTC_BOOTSTRAP_SHA256,
  PTC_MAX_TIMEOUT_MS,
  PTC_TIMEOUT_MS,
} from "../../src/vm"
import BotVmFileSystem from "../../src/vm/plugins/fs"
import FullAccessSandboxPolicy from "../../src/vm/plugins/full-access-policy"
import BotVmPtcRuntime from "../../src/vm/plugins/ptc-runtime"
import BotVmSandbox from "../../src/vm/plugins/sandbox"
import BotVmSsh from "../../src/vm/plugins/ssh"
import BotVmSubprocess from "../../src/vm/plugins/subprocess"

const require = createRequire(import.meta.url)
const helper = join(require.resolve("@deepseek-ai/dsh-ssh/protocol"), "..", "helper.js")
const bootstrap = join(require.resolve("@deepseek-ai/dsh-ptc-runtime-node"), "..", "process.js")
const sha256 = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex")

let dir: string
let path: string | undefined
let workspace: string
let configFile: string

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "ptc-runtime-"))
  mkdirSync(join(dir, "bin"))
  copyFileSync(
    fileURLToPath(new URL("./support/ssh-stub.mjs", import.meta.url)),
    join(dir, "bin", "ssh"),
  )
  chmodSync(join(dir, "bin", "ssh"), 0o755)
  workspace = join(dir, "workspace")
  mkdirSync(workspace)
  configFile = join(dir, "bot.conf")
  writeFileSync(configFile, "Host dsh-bot-test\n")
  writeFileSync(join(dir, "ssh.log"), "")
  path = process.env.PATH
  process.env.PATH = `${join(dir, "bin")}:${path ?? ""}`
  process.env.SSH_STUB_LOG = join(dir, "ssh.log")
})

afterAll(() => {
  process.env.PATH = path
  rmSync(dir, { recursive: true, force: true })
})

class Projections extends Service {
  constructor(ctx: Context) {
    super(ctx, "sessionProjections")
  }
  async register() {
    return { stateOf: () => undefined }
  }
}

async function until<T>(read: () => T | undefined): Promise<T> {
  for (let wait = 0; wait < 100; wait++) {
    const value = read()
    if (value !== undefined) return value
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  throw new Error("the service did not come up")
}

async function startBot() {
  const root = new Context()
  root.provide("botVm", { fault: () => {} })
  const fibers = [
    root.plugin(BotVmSsh, {
      botId: "test",
      host: "dsh-bot-test",
      configFile,
      launch: {
        kind: "node-script",
        node: process.execPath,
        bootstrapPath: bootstrap,
        bootstrapHash: sha256(bootstrap),
      },
      helper,
      helperHash: sha256(helper),
      workspace,
    }),
    root.plugin(Projections),
    root.plugin(FullAccessSandboxPolicy, { workspaceRoot: workspace }),
    root.plugin(BotVmFileSystem),
    root.plugin(BotVmSubprocess),
    root.plugin(BotVmSandbox),
    root.plugin(BotVmPtcRuntime, {
      launch: { kind: "node-script", executable: process.execPath, bootstrapPath: bootstrap },
      timeoutMs: PTC_TIMEOUT_MS,
      maxTimeoutMs: PTC_MAX_TIMEOUT_MS,
    }),
  ]
  await Promise.all(fibers)
  const runtime = await until(() => root.get("ptcRuntime") as PtcRuntime | undefined)
  return { fibers, runtime }
}

describe("PTC in a bot's environment", () => {
  it("pins the sha256 of the SSH helper and the PTC bootstrap of the DSH version it is built for", () => {
    expect(sha256(helper)).toBe(HELPER_SHA256)
    expect(sha256(bootstrap)).toBe(PTC_BOOTSTRAP_SHA256)
    const script = readFileSync(
      fileURLToPath(new URL("../../../../infra/vm/build-base-image.sh", import.meta.url)),
      "utf8",
    )
    expect(script).toContain(`HELPER_SHA256=\${HELPER_SHA256:-${HELPER_SHA256}}`)
    expect(script).toContain(
      `PTC_BOOTSTRAP_SHA256=\${PTC_BOOTSTRAP_SHA256:-${PTC_BOOTSTRAP_SHA256}}`,
    )
  })

  it("runs a program through the helper with the verified bootstrap, its tool calls answered on the Host", async () => {
    const { fibers, runtime } = await startBot()
    expect(runtime.sandboxMode).toBeUndefined()
    expect(runtime.timeout).toEqual({ defaultMs: 600_000, maxMs: 3_600_000 })
    const calls: unknown[] = []
    const result = await runtime.run(
      runtime.resolve({
        program:
          "console.log(process.cwd()); const sum = await tools.add({ a: 1, b: 2 }); console.log(sum)",
        bindings: [
          {
            global: "tools",
            functions: {
              add: async (args) => {
                calls.push(args)
                const { a, b } = args as { a: number; b: number }
                return a + b
              },
            },
          },
        ],
        cwd: workspace,
      }),
    )
    expect(result).toMatchObject({
      output: [
        { type: "text", text: `${workspace}\n` },
        { type: "text", text: "3\n" },
      ],
      sandbox: { mode: "danger-full-access", denied: false },
    })
    expect(calls).toEqual([{ a: 1, b: 2 }])
    for (const fiber of fibers.reverse()) await fiber.dispose()
  }, 60_000)

  it("runs programs as DSH's scoped REPL, whose names stay with the Agent that declared them", async () => {
    const { fibers, runtime } = await startBot()
    expect(runtime.programFormat).toBe("scoped-repl")
    expect(runtime.retainsState).toBe(true)
    const run = (program: string, stateOwner?: object) =>
      runtime.run(
        runtime.resolve({
          program,
          bindings: [],
          cwd: workspace,
          ...(stateOwner === undefined ? {} : { stateOwner }),
        }),
      )
    const agent = {}
    expect(await run("const probe = 41", agent)).not.toHaveProperty("error")
    expect(await run("console.log(probe + 1)", agent)).toMatchObject({
      output: [{ type: "text", text: "42\n" }],
    })
    expect(await run("console.log(typeof probe)", {})).toMatchObject({
      output: [{ type: "text", text: "undefined\n" }],
    })
    expect(await run("console.log(typeof probe)")).toMatchObject({
      output: [{ type: "text", text: "undefined\n" }],
    })
    await runtime.release(agent)
    expect(await run("console.log(typeof probe)", agent)).toMatchObject({
      output: [{ type: "text", text: "undefined\n" }],
    })
    for (const fiber of fibers.reverse()) await fiber.dispose()
  }, 60_000)

  it("refuses to confine anything: the VM is the boundary, nothing runs unconfined by mistake", async () => {
    const root = new Context()
    await root.plugin(BotVmSandbox)
    const sandbox = root.get("sandbox") as SandboxProvider
    await expect(
      sandbox.confine(["true"], { mode: "workspace-write", workspaceRoot: "/home/bot/workspace" }),
    ).rejects.toMatchObject({ code: "SANDBOX_UNAVAILABLE" })
  })
})
