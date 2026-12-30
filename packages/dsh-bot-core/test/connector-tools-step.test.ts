import { Context, Service } from "@deepseek-ai/cordis"
import { bindScopeParent, createScope } from "@deepseek-ai/dsh-scope"
import { type ToolStep, ToolsService } from "@deepseek-ai/dsh-tools"
import { NativeToolRegistry } from "@deepseek-ai/dsh-tools/pipeline"
import { afterEach, describe, expect, it } from "vitest"
import { BOT_SERVICE } from "../src/contract"
import { createIsolation } from "../src/host/preset/isolation"
import { createToolViewKeeper, type ToolViewKeeper } from "../src/host/tools/tool-views"
import {
  AGENT_BELONGS_TO_BOT,
  ATTACH_AGENT_TOOLS,
  ATTACH_TOOL_VIEW,
  type BotAgentToolSource,
  type BotToolView,
  CALL_CONNECTOR_TOOL,
  CONNECTOR_TOOLS_AVAILABLE,
  type ConnectorToolDescription,
  WATCH_CONNECTOR_TOOLS,
  WATCH_TOOL_AVAILABILITY,
} from "../src/internal"
import BotConnectorTools from "../src/plugins/connectors"
import BotPtcToolRegistry from "../src/plugins/tool-registry-ptc"
import { mountSystemPrompt } from "./support/prompt"
import { TestAgents } from "./support/tools"

type Tools = Record<string, (args: object) => Promise<unknown>>
type Program = (tools: Tools) => Promise<void>

const described = (name: string, description = `${name}.`): ConnectorToolDescription => ({
  name,
  description,
  parameters: { type: "object", properties: {}, additionalProperties: false },
})

const DESCRIPTIONS = [
  described("gcal_accounts"),
  described("linear_create_label"),
  described("linear_list_issues"),
]

class FakeBot extends Service {
  publish: (tools: readonly ConnectorToolDescription[]) => void = () => {}

  constructor(
    ctx: Context,
    private readonly views: ToolViewKeeper,
  ) {
    super(ctx, BOT_SERVICE)
  }

  [ATTACH_TOOL_VIEW](botId: string, token: string, view: BotToolView) {
    return this.views.attach(botId, token, view)
  }

  [ATTACH_AGENT_TOOLS](botId: string, token: string, registry: BotAgentToolSource) {
    return this.views.attachAgentTools(botId, token, registry)
  }

  [AGENT_BELONGS_TO_BOT]() {
    return true
  }

  [WATCH_TOOL_AVAILABILITY]() {
    return () => {}
  }

  [CONNECTOR_TOOLS_AVAILABLE]() {
    return new Set(DESCRIPTIONS.map(({ name }) => name))
  }

  [WATCH_CONNECTOR_TOOLS](
    _botId: string,
    _token: string,
    listener: (tools: readonly ConnectorToolDescription[]) => void,
  ) {
    this.publish = listener
    listener(DESCRIPTIONS)
    return () => {}
  }

  [CALL_CONNECTOR_TOOL]() {
    return Promise.resolve({ text: "ok", data: null })
  }
}

class ProgramRuntime extends Service {
  readonly language = "typescript"
  readonly isolation = "test"
  program: Program = async () => {}

  constructor(ctx: Context) {
    super(ctx, "ptcRuntime")
  }

  resolve(request: object) {
    return { cwd: "/home/bot/workspace", timeoutMs: null, ...request }
  }

  async run(spec: {
    readonly bindings: readonly { readonly global: string; readonly functions: Tools }[]
  }) {
    const tools = spec.bindings.find((binding) => binding.global === "tools")
    if (tools === undefined) throw new Error("the program has no tools")
    await this.program(tools.functions)
    return { output: [] }
  }
}

class FakeWorkingDirectory extends Service {
  constructor(ctx: Context) {
    super(ctx, "workingDirectory")
  }

  async ensure() {
    return "/home/bot/workspace"
  }
}

const disposers: (() => Promise<void>)[] = []

afterEach(async () => {
  for (const dispose of disposers.splice(0).reverse()) await dispose()
})

async function setup() {
  const root = new Context()
  await mountSystemPrompt(root)
  await root.plugin(ToolsService)
  const tools = root.get("tools") as unknown as ToolsService
  tools.setRoot(new NativeToolRegistry())
  const views = createToolViewKeeper()
  await root.plugin(FakeBot, views)
  await root.plugin(ProgramRuntime)
  await root.plugin(FakeWorkingDirectory)
  await root.plugin(TestAgents)
  const bot = root.get(BOT_SERVICE) as unknown as FakeBot
  const runtime = root.get("ptcRuntime") as unknown as ProgramRuntime

  const presetKey = {}
  const agent = {
    id: "session-a",
    ctx: root,
    session: { id: "session-a", header: {}, firstLiveSeq: 0, append: () => {} },
  }
  bindScopeParent(agent, presetKey)
  const agents = root.get("agents") as unknown as TestAgents
  agents.add(agent as never)
  const scope = createScope(root, agent)
  disposers.push(() => scope.dispose())
  await scope.ctx.fiber.await()
  agent.ctx = scope.ctx

  const preset = createScope(root, presetKey)
  disposers.push(() => preset.dispose())
  await preset.ctx.fiber.await()
  await preset.ctx.plugin(BotConnectorTools, { botId: "a", token: "t1" })
  await preset.ctx.plugin(BotPtcToolRegistry, { botId: "a", token: "t1" })
  await preset.ctx.fiber.await()

  const scoped = () => agent.ctx.get("tools") as unknown as ToolsService
  const isolation = createIsolation<typeof agent>({
    presetOf: () => "bot-a",
    sessionOf: () => ({ kind: "bot", botId: "a" }),
    isBot: (botId) => botId === "a",
    registration: () => ({ revision: "r1", hostTools: [], toolExecution: "ptc" }),
    parentOf: () => undefined,
    globalTools: () => tools.getAll(),
    visibleTools: (live) => views.viewOf(live as never)?.visible(live as never),
    offeredTools: (live) => views.offered(live as never),
    restrict: (_live, deny) => scoped().restrict({ deny: [...deny] }),
    guard: (_live, guard) =>
      scoped().guard((execution) =>
        guard({
          name: execution.name,
          direct: execution.parent === undefined,
          definition: execution.definition,
        }),
      ),
    agents: () => [agent],
    label: (live) => live.id,
    warn: (message) => {
      throw new Error(message)
    },
  })
  isolation.created(agent)

  const step = (): ToolStep => {
    const declarations = tools.getAll(agent)
    return {
      agent,
      declarations,
      declares: (entry: object) => declarations.includes(entry as never),
    } as unknown as ToolStep
  }
  const run = async (program: Program) => {
    runtime.program = program
    const batch = await tools.execute({
      calls: [
        {
          type: "tool-call",
          id: "call-1" as never,
          name: "run_code",
          arguments: JSON.stringify({ code: "test", description: "Test" }),
        },
      ],
      signal: new AbortController().signal,
      agent: agent as never,
      toolStep: step(),
    })
    const result = batch.results[0]?.result
    if (result?.isError !== false) throw new Error(JSON.stringify(result))
  }
  return { bot, run }
}

const outcome = (call: Promise<unknown> | undefined) =>
  Promise.resolve(call).then(
    () => "ran",
    (error: unknown) => (error instanceof Error ? error.message : String(error)),
  )

describe("connector tools that are published again while a run_code program runs", () => {
  it("still run when nothing about them changed", async () => {
    const { bot, run } = await setup()
    const outcomes: string[] = []
    await run(async (tools) => {
      outcomes.push(await outcome(tools.linear_list_issues?.({})))
      bot.publish(structuredClone(DESCRIPTIONS))
      outcomes.push(await outcome(tools.linear_list_issues?.({})))
      outcomes.push(await outcome(tools.gcal_accounts?.({})))
    })
    expect(outcomes).toEqual(["ran", "ran", "ran"])
  })

  it("stop only the tool that changed, until the next program", async () => {
    const { bot, run } = await setup()
    const outcomes: string[] = []
    await run(async (tools) => {
      bot.publish(
        DESCRIPTIONS.map((item) =>
          item.name === "linear_create_label" ? described(item.name, "Changed.") : item,
        ),
      )
      outcomes.push(await outcome(tools.linear_list_issues?.({})))
      outcomes.push(await outcome(tools.linear_create_label?.({})))
    })
    expect(outcomes[0]).toBe("ran")
    expect(outcomes[1]).toContain("was updated after this step started")
    await run(async (tools) => {
      outcomes.push(await outcome(tools.linear_create_label?.({})))
    })
    expect(outcomes[2]).toBe("ran")
  })
})
