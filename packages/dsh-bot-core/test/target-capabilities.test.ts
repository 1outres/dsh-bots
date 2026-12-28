import {
  type AnyConnectorDefinition,
  type ConnectorEntryView,
  connectorTools,
  defineConnector,
  type TargetRef,
} from "@loutres/dsh-connectors/contract"
import { describe, expect, it, vi } from "vitest"
import type {
  BotEnvironment,
  BotEnvironmentSpawn,
  BotVaultAccess,
} from "../src/capabilities-contract"
import { createBotCapabilities } from "../src/host/target/capabilities"
import { createBotTargetKind } from "../src/host/target/kind"
import { connectorHubFixture } from "./support/connector-hub"

const bot: TargetRef = { kind: "bot", id: "b1" }

const entry: ConnectorEntryView = {
  id: "entry-1",
  source: "catalog",
  connector: "wiki",
  scope: { kind: "target", target: bot },
}

function environment(): BotEnvironment & { spawn: ReturnType<typeof vi.fn> } {
  const process = {
    stdin: { write: async () => {}, end: async () => {} },
    stdout: (async function* () {})(),
    stderr: () => "",
    done: Promise.resolve({ exitCode: 0, signal: null }),
    terminate: () => {},
  }
  return {
    workspace: "/home/bot/workspace",
    readFile: vi.fn(async () => new Uint8Array([1, 2])),
    writeFile: vi.fn(async () => {}),
    exec: vi.fn(async () => ({
      exitCode: 0,
      signal: null,
      timedOut: false,
      stdout: new Uint8Array(),
      stdoutTruncated: false,
      stderr: "",
    })),
    spawn: vi.fn(async (_spec: BotEnvironmentSpawn) => process),
  }
}

function setup() {
  const env = environment()
  const access = {} as BotVaultAccess
  const release = vi.fn()
  const forRun = vi.fn(() => ({ access, release }))
  const capabilities = createBotCapabilities({
    environment: () => env,
    vault: { forRun },
    identity: (id) =>
      id === "b1" ? { id, name: "Bot", language: "en", timezone: "Asia/Tokyo" } : undefined,
  })
  return { env, access, release, forRun, capabilities }
}

const scopeOf = (tool?: string) => {
  const lifetime = new AbortController()
  return {
    lifetime,
    scope: {
      target: bot,
      entry,
      signal: new AbortController().signal,
      lifetime: lifetime.signal,
      sessionId: "s1",
      ...(tool === undefined ? {} : { tool }),
    },
  }
}

describe("the bot target's capabilities", () => {
  it("declares the three public capabilities and the three bot ones", () => {
    const { capabilities } = setup()
    expect(capabilities(bot).keys).toEqual([
      "files.read",
      "files.write",
      "process",
      "bot.environment",
      "bot.vault",
      "bot.identity",
    ])
  })

  it("opens files and processes in the bot's VM", async () => {
    const { capabilities, env } = setup()
    const { scope } = scopeOf("read")
    const files = capabilities(bot).open("files.read", scope)
    expect(files.root).toBe("/home/bot/workspace")
    const signal = new AbortController().signal
    expect(await files.readFile("a.txt", { maxBytes: 10, signal })).toEqual(new Uint8Array([1, 2]))
    expect(env.readFile).toHaveBeenCalledWith("a.txt", { maxBytes: 10, signal })
    const written = capabilities(bot).open("files.write", scope)
    await written.writeFile("a.txt", new Uint8Array([3]), { mode: 0o600, signal })
    expect(env.writeFile).toHaveBeenCalledWith("a.txt", new Uint8Array([3]), {
      mode: 0o600,
      signal,
    })
    const process = capabilities(bot).open("process", scope)
    expect(process.location).toBe("isolated")
    expect(process.review({ argv: ["ls"] })).toEqual({ kind: "allowed" })
    const spawnSignal = new AbortController().signal
    await process.spawn({ argv: ["ls"], cwd: "/tmp", env: { A: "1" } }, spawnSignal)
    expect(env.spawn).toHaveBeenCalledWith({
      argv: ["ls"],
      cwd: "/tmp",
      env: { A: "1" },
      signal: spawnSignal,
    })
  })

  it("returns the whole environment and the bot's identity", () => {
    const { capabilities, env } = setup()
    const { scope } = scopeOf()
    expect(capabilities(bot).open("bot.environment", scope)).toBe(env)
    expect(capabilities(bot).open("bot.identity", scope)).toEqual({
      id: "b1",
      name: "Bot",
      language: "en",
      timezone: "Asia/Tokyo",
    })
    const missing = createBotCapabilities({
      environment: () => env,
      vault: { forRun: vi.fn() },
      identity: () => undefined,
    })
    expect(() => missing(bot).open("bot.identity", scope)).toThrow('bot "b1" does not exist')
  })

  it("opens a vault login for a tool and releases it when the run ends", () => {
    const { capabilities, forRun, release, access } = setup()
    const { scope, lifetime } = scopeOf("edit")
    expect(capabilities(bot).open("bot.vault", scope)).toBe(access)
    expect(forRun).toHaveBeenCalledWith({
      botId: "b1",
      connector: "wiki",
      tool: "edit",
      sessionId: "s1",
      signal: scope.signal,
    })
    lifetime.abort()
    expect(release).toHaveBeenCalledTimes(1)
    const withoutTool = scopeOf()
    expect(() => capabilities(bot).open("bot.vault", withoutTool.scope)).toThrow(
      "bot.vault is available only to a connector tool",
    )
  })

  it("refuses a capability the connector did not declare", async () => {
    const platform = await connectorHubFixture()
    try {
      const { tool } = connectorTools<unknown, undefined>()
      const wiki: AnyConnectorDefinition = defineConnector({
        id: "wiki",
        name: { en: "Wiki" },
        description: { en: "Wiki" },
        icon: { kind: "builtin", name: "book" },
        tools: [
          tool({
            name: "read",
            description: "Read.",
            parameters: {},
            permission: { default: "allow" },
            preview: () => ({ title: "Read", fields: [] }),
            execute: async (_args, run) => {
              run.capability("files.read")
              return { text: "read" }
            },
          }),
        ],
      })
      platform.hub.registerConnector(wiki)
      const { env } = setup()
      const kind = platform.hub.registerTargetKind(
        createBotTargetKind({
          targets: { list: () => [{ ...bot, title: "Bot" }], subscribe: () => () => {} },
          capabilities: createBotCapabilities({
            environment: () => env,
            vault: { forRun: vi.fn() },
            identity: () => undefined,
          }),
          environmentState: () => ({ ready: true, generation: "g1" }),
          admit: () => ({ admitted: true }),
          escalate: (request) => request.permission,
          broker: { submit: async () => ({ kind: "refused", reason: "not asked" }) },
        }),
      )
      const added = await platform.hub.entries.add({
        source: { id: "catalog", input: { connector: "wiki" } },
        scope: { kind: "target", target: bot },
        base: { accounts: [], settings: {}, permissions: {} },
      })
      expect(added.ok).toBe(true)
      const outcome = await kind.surface(bot).call({
        sessionId: "s1",
        sessionClass: "main",
        toolName: "wiki_read",
        args: {},
        signal: new AbortController().signal,
      })
      expect(outcome).toMatchObject({
        kind: "refused",
        reason: expect.stringContaining('capability "files.read" is not declared'),
      })
    } finally {
      await platform.dispose()
    }
  })
})
