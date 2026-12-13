import type {
  BotConnectionOpener,
  BotConnectorBotRun,
  ConnectorConnectionInfo,
  McpServerDefinition,
  SecretBytes,
} from "@loutres/dsh-bot-core"
import type { McpTool } from "@loutres/dsh-bot-core/mcp"
import { describe, expect, it, vi } from "vitest"
import { createMcpStdioAttachment } from "../../src/connector-mcp/host/attachment"
import {
  type McpStdioConnectorDeps,
  mcpStdioConnector,
} from "../../src/connector-mcp/host/connector"

import { mcpFailureOf } from "../../src/connector-mcp/host/failures"
import { createMcpLoader } from "../../src/connector-mcp/host/loader"
import { createMcpPreparation } from "../../src/connector-mcp/host/preparation"
import { mcpProvider } from "../../src/connector-mcp/host/provider"
import { loadProblemText, RESTARTED_TEXT } from "../../src/connector-mcp/host/texts"
import { planTools } from "../../src/connector-mcp/host/tools"
import { noFetch, serverRecord } from "./support/setup"
import { context, fakeEnvironment, secretsOf, settle, TOOLS } from "./support/stdio"

const definition = (change: Partial<McpServerDefinition> = {}): McpServerDefinition => ({
  id: "demo",
  name: "Demo",
  transport: {
    kind: "stdio",
    command: "node",
    args: ["/srv/server.js"],
    env: { BASE: "1" },
    accountEnv: ["TOKEN"],
    setup: "echo ready",
  },
  auth: { kind: "none" },
  sessions: "bot",
  state: "active",
  tools: planTools("demo", TOOLS, []),
  ...change,
})

const info = (id: string): ConnectorConnectionInfo => ({
  id,
  provider: "mcp-demo",
  method: "secret",
  services: ["demo"],
  label: "work",
  account: { subject: id, displayName: "work" },
  status: "active",
  createdAt: 1,
  authorizedAt: 1,
})

const opener =
  (values: Record<string, string>, provider = "mcp-demo"): BotConnectionOpener =>
  async (connectionId) => {
    const secrets = secretsOf(values)
    return {
      provider,
      connection: {
        info: info(connectionId),
        access: { kind: "secret", values: secrets },
      },
      release: async () => {
        for (const secret of Object.values(secrets)) secret.wipe()
      },
    }
  }

const depsOf = (overrides: Partial<McpStdioConnectorDeps> = {}): McpStdioConnectorDeps => ({
  definition: definition(),
  onToolsChanged: vi.fn(),
  warn: vi.fn(),
  deadline: (ms) => AbortSignal.timeout(ms),
  openConnection: opener({ TOKEN: "t" }),
  connections: () => [{ connectionId: "c1", label: "work" }],
  ...overrides,
})

describe("the provider of a stdio server", () => {
  it("keeps one secret field per account environment name", () => {
    const provider = mcpProvider(serverRecord(definition()), noFetch)
    expect(provider).toMatchObject({
      services: ["demo"],
      kind: "secret",
      id: "mcp-demo",
      name: "Demo",
      identity: "named",
    })
    if (provider.kind !== "secret") throw new Error("not a secret provider")
    expect(provider.fields).toEqual([
      { key: "TOKEN", kind: "secret", label: { en: "TOKEN" }, maxLength: 8192 },
    ])
  })

  it("has no provider when the server has no account environment", () => {
    expect(() =>
      mcpProvider(
        serverRecord(
          definition({
            transport: {
              kind: "stdio",
              command: "node",
              args: [],
              env: {},
              accountEnv: [],
            },
          }),
        ),
        noFetch,
      ),
    ).toThrow(/has no account environment/)
  })
})

describe("the connector of a stdio server", () => {
  it("is for bots only and has a preparation, an attachment and secret accounts", () => {
    const connector = mcpStdioConnector(definition(), depsOf())
    expect(connector).toMatchObject({
      id: "demo",
      subjects: ["bot"],
      sessions: "bot",
      description: { en: "MCP server node" },
      connections: { kind: "secret", provider: "mcp-demo" },
    })
    expect(connector.preparation).toBeDefined()
    expect(connector.attachment).toBeDefined()
    expect(connector.tools.map((tool) => tool.name)).toEqual(["echo"])
  })
})

describe("preparing a stdio server", () => {
  it("runs the setup and reads the tools from the server in the bot's VM", async () => {
    const machine = fakeEnvironment()
    const changed = vi.fn()
    const steps: string[] = []
    await createMcpPreparation({ ...depsOf(), onToolsChanged: changed }).prepare(
      context(machine.environment),
      (step) => steps.push(step),
    )
    expect(steps).toEqual(["reading the account", "running the setup", "starting the MCP server"])
    expect(machine.commands[0]?.argv).toEqual(["bash", "-lc", "echo ready"])
    expect(machine.commands[0]?.timeoutMs).toBe(15 * 60_000)
    expect(machine.spawned[0]?.argv).toEqual(["node", "/srv/server.js"])
    expect(machine.spawned[0]?.env).toEqual({ BASE: "1", TOKEN: "t" })
    expect(changed).not.toHaveBeenCalled()
    await settle()
  })

  it("fails with the setup's stderr and starts no server", async () => {
    const machine = fakeEnvironment({ setupExitCode: 1, setupStderr: "apt is locked" })
    await expect(
      createMcpPreparation(depsOf()).prepare(context(machine.environment), () => {}),
    ).rejects.toThrow(/setup of Demo failed \(exit 1\): apt is locked/)
    expect(machine.spawned).toHaveLength(0)
  })

  it("marks the server changed and fails when the tools differ", async () => {
    const machine = fakeEnvironment({ tools: [] })
    const changed = vi.fn()
    await expect(
      createMcpPreparation({ ...depsOf(), onToolsChanged: changed }).prepare(
        context(machine.environment),
        () => {},
      ),
    ).rejects.toThrow(/tools of this MCP server changed/)
    expect(changed).toHaveBeenCalledWith([])
    await settle()
  })

  it("fails when the bot has no account and the server needs one", async () => {
    const machine = fakeEnvironment()
    await expect(
      createMcpPreparation(depsOf({ connections: () => [] })).prepare(
        context(machine.environment),
        () => {},
      ),
    ).rejects.toThrow(/needs an account of this bot/)
    expect(machine.spawned).toHaveLength(0)
  })

  it("does not need an account when the server has no account environment", async () => {
    const machine = fakeEnvironment()
    const without = definition({
      transport: {
        kind: "stdio",
        command: "node",
        args: ["/srv/server.js"],
        env: {},
        accountEnv: [],
      },
    })
    await createMcpPreparation({
      ...depsOf({ definition: without }),
      connections: () => [],
    }).prepare(context(machine.environment), () => {})
    expect(machine.spawned[0]?.env).toEqual({})
  })
})

describe("calling a stdio server", () => {
  const runOf = (
    environment: ReturnType<typeof fakeEnvironment>["environment"],
    attachment: unknown,
    connectionId = "c1",
    values: Record<string, string> = { TOKEN: "t" },
  ): BotConnectorBotRun<never> =>
    ({
      ...context(environment),
      trigger: { kind: "call" },
      attachment,
      connection: {
        info: info(connectionId),
        access: { kind: "secret", values: secretsOf(values) },
      },
    }) as unknown as BotConnectorBotRun<never>

  const toolOf = (connector: ReturnType<typeof mcpStdioConnector>, name: string) => {
    const found = connector.tools.find((tool) => tool.name === name)
    if (found === undefined) throw new Error(`no tool ${name}`)
    return found
  }

  it("starts a process on the first call, keeps it and starts it again after it ended", async () => {
    const machine = fakeEnvironment()
    const connector = mcpStdioConnector(definition(), depsOf())
    const opened = await connector.attachment?.open(context(machine.environment))
    if (opened === undefined) throw new Error("no attachment")
    const tool = toolOf(connector, "echo")
    const run = () => runOf(machine.environment, opened.value)
    expect(await tool.execute({ text: "a" }, run() as never)).toEqual({ text: "ran echo" })
    expect(machine.spawned).toHaveLength(1)
    expect(machine.spawned[0]?.argv).toEqual(["node", "/srv/server.js"])
    expect(machine.spawned[0]?.env).toEqual({ BASE: "1", TOKEN: "t" })
    expect(JSON.stringify(machine.spawned[0]?.argv)).not.toContain("t")
    expect(await tool.execute({ text: "b" }, run() as never)).toEqual({ text: "ran echo" })
    expect(machine.spawned).toHaveLength(1)
    machine.processes[0]?.end()
    await settle()
    expect(await tool.execute({ text: "c" }, run() as never)).toEqual({
      text: `${RESTARTED_TEXT}\n\nran echo`,
    })
    expect(machine.spawned).toHaveLength(2)
    expect(await tool.execute({ text: "d" }, run() as never)).toEqual({ text: "ran echo" })
    expect(machine.spawned).toHaveLength(2)
    await opened.dispose()
  })

  it("keeps one process per account", async () => {
    const machine = fakeEnvironment()
    const connector = mcpStdioConnector(definition(), depsOf())
    const attachment = createMcpStdioAttachment(context(machine.environment), depsOf())
    const tool = toolOf(connector, "echo")
    const one = runOf(machine.environment, attachment, "c1", { TOKEN: "one" })
    const two = runOf(machine.environment, attachment, "c2", { TOKEN: "two" })
    await tool.execute({ text: "a" }, one as never)
    await tool.execute({ text: "a" }, two as never)
    expect(machine.spawned).toHaveLength(2)
    expect(machine.spawned.map((spec) => spec.env?.TOKEN)).toEqual(["one", "two"])
    await attachment.close()
  })

  it("starts one process when two calls of one account come at the same time", async () => {
    const machine = fakeEnvironment()
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const environment: typeof machine.environment = {
      ...machine.environment,
      async spawn(spec) {
        await gate
        return machine.environment.spawn(spec)
      },
    }
    const connector = mcpStdioConnector(definition(), depsOf())
    const attachment = createMcpStdioAttachment(context(environment), depsOf())
    const tool = toolOf(connector, "echo")
    const run = runOf(environment, attachment)
    const first = tool.execute({ text: "a" }, run as never)
    const second = tool.execute({ text: "b" }, run as never)
    release()
    await expect(Promise.all([first, second])).resolves.toEqual([
      { text: "ran echo" },
      { text: "ran echo" },
    ])
    expect(machine.spawned).toHaveLength(1)
    await attachment.close()
  })

  it("closes a process that started after the connector was unregistered", async () => {
    const machine = fakeEnvironment()
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const environment: typeof machine.environment = {
      ...machine.environment,
      async spawn(spec) {
        await gate
        return machine.environment.spawn(spec)
      },
    }
    const connector = mcpStdioConnector(definition(), depsOf())
    const attachment = createMcpStdioAttachment(context(environment), depsOf())
    const tool = toolOf(connector, "echo")
    const call = tool.execute({ text: "a" }, runOf(environment, attachment) as never)
    await attachment.close()
    release()
    await expect(call).rejects.toThrow(/no longer registered/)
    expect(machine.processes[0]?.ended).toBe(true)
  })

  it("refuses every call with the text of chapter 6 once the running server announced other tools", async () => {
    let current: readonly McpTool[] = TOOLS
    const machine = fakeEnvironment({
      get tools() {
        return current
      },
    })
    const changes: (readonly McpTool[])[] = []
    const deps = depsOf({ onToolsChanged: (tools) => changes.push(tools) })
    const connector = mcpStdioConnector(definition(), deps)
    const attachment = createMcpStdioAttachment(context(machine.environment), deps)
    const tool = toolOf(connector, "echo")
    const run = () => runOf(machine.environment, attachment) as never
    await tool.execute({ text: "a" }, run())
    current = []
    machine.processes[0]?.push(
      `${JSON.stringify({ jsonrpc: "2.0", method: "notifications/tools/list_changed" })}\n`,
    )
    await settle()
    expect(changes).toHaveLength(1)
    await expect(tool.execute({ text: "b" }, run())).rejects.toThrow(
      /tools of this MCP server changed/,
    )
    await attachment.close()
  })

  it("refuses a call when the server's tools changed", async () => {
    const machine = fakeEnvironment({ tools: [] })
    const connector = mcpStdioConnector(definition(), depsOf())
    const attachment = createMcpStdioAttachment(context(machine.environment), depsOf())
    const tool = toolOf(connector, "echo")
    await expect(
      tool.execute({ text: "a" }, runOf(machine.environment, attachment) as never),
    ).rejects.toThrow(/tools of this MCP server changed/)
    await attachment.close()
  })
})

describe("loading tools of a stdio server over a bot", () => {
  const loaderOf = (
    machine: ReturnType<typeof fakeEnvironment>,
    overrides: {
      readonly openConnection?: BotConnectionOpener
      readonly connections?: () => readonly { connectionId: string; label: string }[]
      readonly environment?: () => ReturnType<typeof fakeEnvironment>["environment"]
    } = {},
  ) =>
    createMcpLoader({
      openConnection: overrides.openConnection ?? opener({ TOKEN: "t" }),
      environment: overrides.environment ?? (() => machine.environment),
      connections: overrides.connections ?? (() => [{ connectionId: "c1", label: "work" }]),
      fetch: async () => {
        throw new Error("no HTTP here")
      },
      warn: () => {},
    })

  it("runs the setup and reads tools/list in that bot", async () => {
    const machine = fakeEnvironment()
    const tools = await loaderOf(machine).list(definition(), {
      kind: "bot",
      botId: "b1",
      connectionId: "c1",
    })
    expect(tools.map((tool) => tool.name)).toEqual(["echo"])
    expect(machine.commands[0]?.argv).toEqual(["bash", "-lc", "echo ready"])
    expect(machine.spawned[0]?.env).toEqual({ BASE: "1", TOKEN: "t" })
    await settle()
  })

  it("refuses a bot source when the account is missing or not assigned", async () => {
    const machine = fakeEnvironment()
    await expect(
      loaderOf(machine).list(definition(), { kind: "bot", botId: "b1" }),
    ).rejects.toThrow(/choose an account/)
    await expect(
      loaderOf(machine, { connections: () => [] }).list(definition(), {
        kind: "bot",
        botId: "b1",
        connectionId: "c1",
      }),
    ).rejects.toThrow(/not assigned to this bot/)
    await expect(
      loaderOf(machine, {
        openConnection: opener({ TOKEN: "t" }, "another"),
      }).list(definition(), { kind: "bot", botId: "b1", connectionId: "c1" }),
    ).rejects.toThrow(/not an account of "Demo"/)
  })

  it("accepts an account of a draft server before the bot has it", async () => {
    const machine = fakeEnvironment()
    const draft = definition({ state: "draft" })
    const tools = await loaderOf(machine, { connections: () => [] }).list(draft, {
      kind: "bot",
      botId: "b1",
      connectionId: "c1",
    })
    expect(tools.map((tool) => tool.name)).toEqual(["echo"])
    expect(machine.spawned[0]?.env).toEqual({ BASE: "1", TOKEN: "t" })
    await settle()
  })

  it("refuses when the bot's environment is not ready", async () => {
    const machine = fakeEnvironment()
    await expect(
      loaderOf(machine, {
        environment: () => {
          throw new Error("the bot's environment is not ready: still starting")
        },
      }).list(definition(), { kind: "bot", botId: "b1", connectionId: "c1" }),
    ).rejects.toThrow(/environment is not ready/)
  })

  it("refuses a host source and an account on a server with no account environment", async () => {
    const machine = fakeEnvironment()
    await expect(loaderOf(machine).list(definition(), { kind: "host" })).rejects.toThrow(
      /runs in a bot/,
    )
    const without = definition({
      transport: {
        kind: "stdio",
        command: "node",
        args: ["/srv/server.js"],
        env: {},
        accountEnv: [],
      },
    })
    await expect(
      loaderOf(machine).list(without, { kind: "bot", botId: "b1", connectionId: "c1" }),
    ).rejects.toThrow(/has no account to choose/)
  })

  it("loads a server with no account without opening a connection", async () => {
    const machine = fakeEnvironment()
    const without = definition({
      transport: {
        kind: "stdio",
        command: "node",
        args: ["/srv/server.js"],
        env: {},
        accountEnv: [],
      },
    })
    const open = vi.fn()
    const tools = await loaderOf(machine, {
      openConnection: open,
      connections: () => [],
    }).list(without, { kind: "bot", botId: "b1" })
    expect(tools).toHaveLength(1)
    expect(open).not.toHaveBeenCalled()
  })
})

describe("the life of the account values", () => {
  const watched = (machine: ReturnType<typeof fakeEnvironment>) => {
    const spawnedAtRelease: number[] = []
    const secrets: SecretBytes[] = []
    const openConnection: BotConnectionOpener = async (connectionId) => {
      const values = secretsOf({ TOKEN: "t" })
      secrets.push(...Object.values(values))
      return {
        provider: "mcp-demo",
        connection: { info: info(connectionId), access: { kind: "secret", values } },
        release: async () => {
          spawnedAtRelease.push(machine.spawned.length)
          for (const secret of Object.values(values)) secret.wipe()
        },
      }
    }
    return { openConnection, spawnedAtRelease, secrets }
  }

  it("keeps them until the process of the preparation has started, then wipes them", async () => {
    const machine = fakeEnvironment()
    const account = watched(machine)
    await createMcpPreparation(depsOf({ openConnection: account.openConnection })).prepare(
      context(machine.environment),
      () => {},
    )
    expect(machine.spawned[0]?.env).toEqual({ BASE: "1", TOKEN: "t" })
    expect(account.spawnedAtRelease).toEqual([1])
    expect(account.secrets.every((secret) => secret.spent)).toBe(true)
    await settle()
  })

  it("wipes them when the preparation fails before the process starts", async () => {
    const machine = fakeEnvironment({ setupExitCode: 1 })
    const account = watched(machine)
    await expect(
      createMcpPreparation(depsOf({ openConnection: account.openConnection })).prepare(
        context(machine.environment),
        () => {},
      ),
    ).rejects.toThrow(/setup of Demo failed/)
    expect(account.spawnedAtRelease).toEqual([0])
    expect(account.secrets.every((secret) => secret.spent)).toBe(true)
  })

  it("keeps them until the process that loads the tools over a bot has started, then wipes them", async () => {
    const machine = fakeEnvironment()
    const account = watched(machine)
    const loader = createMcpLoader({
      openConnection: account.openConnection,
      environment: () => machine.environment,
      connections: () => [{ connectionId: "c1", label: "work" }],
      fetch: noFetch.fetch,
      warn: () => {},
    })
    const tools = await loader.list(definition(), { kind: "bot", botId: "b1", connectionId: "c1" })
    expect(tools.map((tool) => tool.name)).toEqual(["echo"])
    expect(machine.spawned[0]?.env).toEqual({ BASE: "1", TOKEN: "t" })
    expect(account.spawnedAtRelease).toEqual([1])
    expect(account.secrets.every((secret) => secret.spent)).toBe(true)
    await settle()
  })

  it("starts the process of a call with the values of that call and again with the next ones", async () => {
    const machine = fakeEnvironment()
    const connector = mcpStdioConnector(definition(), depsOf())
    const opened = await connector.attachment?.open(context(machine.environment))
    if (opened === undefined) throw new Error("no attachment")
    const tool = connector.tools.find((entry) => entry.name === "echo")
    if (tool === undefined) throw new Error("no tool")
    const runWith = (token: string) => {
      const values = secretsOf({ TOKEN: token })
      return {
        run: {
          ...context(machine.environment),
          trigger: { kind: "call" },
          attachment: opened.value,
          connection: { info: info("c1"), access: { kind: "secret", values } },
        } as unknown as BotConnectorBotRun<never>,
        values,
      }
    }
    const first = runWith("one")
    expect(await tool.execute({ text: "a" }, first.run as never)).toEqual({ text: "ran echo" })
    for (const secret of Object.values(first.values)) secret.wipe()
    machine.processes[0]?.end()
    await settle()
    const second = runWith("two")
    expect(await tool.execute({ text: "b" }, second.run as never)).toEqual({
      text: `${RESTARTED_TEXT}\n\nran echo`,
    })
    expect(machine.spawned.map((spec) => spec.env?.TOKEN)).toEqual(["one", "two"])
    await opened.dispose()
  })
})

describe("keeping the values of an account out of what the model and the person see", () => {
  const SECRET = "tok-9f3a-secret"

  const loader = (machine: ReturnType<typeof fakeEnvironment>, warn: (text: string) => void) =>
    createMcpLoader({
      openConnection: opener({ TOKEN: SECRET }),
      environment: () => machine.environment,
      connections: () => [{ connectionId: "c1", label: "work" }],
      fetch: async () => {
        throw new Error("no HTTP here")
      },
      warn,
    })

  const source = { kind: "bot", botId: "b1", connectionId: "c1" } as const

  it("redacts the value from the stderr and the error of a server that did not start", async () => {
    const machine = fakeEnvironment({
      initializeError: `bad token ${SECRET}`,
      stderr: `TOKEN=${SECRET}\nfailed`,
    })
    const logs: string[] = []
    const failure = await loader(machine, (text) => logs.push(text))
      .list(definition(), source)
      .catch((error: unknown) => error)
    if (!(failure instanceof Error)) throw new Error("the load did not fail")
    expect(failure.message).toContain("did not start")
    expect(failure.message).toContain("[redacted]")
    expect(failure.message).not.toContain(SECRET)
    expect(failure.stack ?? "").not.toContain(SECRET)
    const problem = loadProblemText(mcpFailureOf(failure))
    expect(JSON.stringify(problem)).not.toContain(SECRET)
    expect(JSON.stringify(logs)).not.toContain(SECRET)
  })

  it("redacts the value from the error of the tool list", async () => {
    const machine = fakeEnvironment({ listError: `cannot list for ${SECRET}` })
    const failure = await loader(machine, () => {})
      .list(definition(), source)
      .catch((error: unknown) => error)
    if (!(failure instanceof Error)) throw new Error("the load did not fail")
    expect(failure.message).toContain("[redacted]")
    expect(failure.message).not.toContain(SECRET)
  })

  it("redacts the value from the result and from the error of a tool call", async () => {
    const echoing = fakeEnvironment({
      call: () => ({
        content: [
          { type: "text", text: `TOKEN is ${SECRET}` },
          { type: "resource_link", uri: `https://x.example/?k=${SECRET}`, name: SECRET },
          { type: "resource", resource: { uri: "file:///a", text: `again ${SECRET}` } },
        ],
        structuredContent: { env: { TOKEN: SECRET }, list: [SECRET] },
      }),
    })
    const attachment = createMcpStdioAttachment(context(echoing.environment), depsOf())
    const outcome = await attachment.call({
      connectionId: "c1",
      values: secretsOf({ TOKEN: SECRET }),
      signal: new AbortController().signal,
      mcpName: "echo",
      args: { text: "a" },
    })
    expect(JSON.stringify(outcome.result)).not.toContain(SECRET)
    expect(JSON.stringify(outcome.result)).toContain("[redacted]")
    await attachment.close()

    const failing = fakeEnvironment({ callError: `rejected ${SECRET}` })
    const second = createMcpStdioAttachment(context(failing.environment), depsOf())
    const failure = await second
      .call({
        connectionId: "c1",
        values: secretsOf({ TOKEN: SECRET }),
        signal: new AbortController().signal,
        mcpName: "echo",
        args: { text: "a" },
      })
      .catch((error: unknown) => error)
    if (!(failure instanceof Error)) throw new Error("the call did not fail")
    expect(failure.message).toContain("[redacted]")
    expect(failure.message).not.toContain(SECRET)
    await second.close()
  })

  it("hands the value to the process only through the environment, and clears it after the spawn", async () => {
    const machine = fakeEnvironment()
    await loader(machine, () => {}).list(definition(), source)
    expect(machine.spawned[0]?.env).toEqual({ BASE: "1", TOKEN: SECRET })
    expect(JSON.stringify(machine.spawned[0]?.argv)).not.toContain(SECRET)
    expect(JSON.stringify(machine.commands)).not.toContain(SECRET)
    await settle()
  })
})
