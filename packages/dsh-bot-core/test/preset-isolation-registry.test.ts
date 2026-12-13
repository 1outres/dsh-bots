import { Context, Service } from "@deepseek-ai/cordis"
import { bindScopeParent, createScope } from "@deepseek-ai/dsh-scope"
import {
  type ToolDefinition,
  type ToolExecution,
  type ToolRegistry,
  ToolsService,
} from "@deepseek-ai/dsh-tools"
import { NativeToolRegistry } from "@deepseek-ai/dsh-tools/pipeline"
import { afterEach, describe, expect, it } from "vitest"
import { BOT_SERVICE } from "../src/contract"
import { createIsolation } from "../src/host/preset/isolation"
import { AgentTools } from "../src/host/tools/agent-tools"
import { createToolViewKeeper, type ToolViewKeeper } from "../src/host/tools/tool-views"
import {
  ATTACH_AGENT_TOOLS,
  ATTACH_TOOL_VIEW,
  type BotAgentToolSource,
  type BotToolView,
} from "../src/internal"
import BotNativeToolRegistry from "../src/plugins/tool-registry-native"
import BotPtcToolRegistry from "../src/plugins/tool-registry-ptc"
import type { BotToolExecution } from "../src/shared/tool-execution"
import { mountSystemPrompt } from "./support/prompt"

const OUTPUT = {
  schema: { type: "object", properties: { text: { type: "string" } } },
  render: () => [],
} as unknown as ToolDefinition["output"]

const definition = (name: string, owner: string): ToolDefinition =>
  ({
    name,
    description: `${name} of ${owner}`,
    parameters: {},
    output: OUTPUT,
    execute: async () => ({ text: owner }),
  }) as unknown as ToolDefinition

class TestBotService extends Service {
  constructor(
    ctx: Context,
    private readonly views: ToolViewKeeper,
  ) {
    super(ctx, BOT_SERVICE)
  }

  [ATTACH_TOOL_VIEW](botId: string, token: string, view: BotToolView): () => void {
    return this.views.attach(botId, token, view)
  }

  [ATTACH_AGENT_TOOLS](botId: string, token: string, registry: BotAgentToolSource): () => void {
    return this.views.attachAgentTools(botId, token, registry)
  }
}

class TestPtcRuntime extends Service {
  readonly language = "typescript"

  constructor(ctx: Context) {
    super(ctx, "ptcRuntime")
  }
}

const scopedTools = (ctx: Context) => ctx.get("tools") as unknown as ToolsService

interface LiveAgent {
  readonly id: string
  ctx: Context
}

const disposers: (() => Promise<void>)[] = []

afterEach(async () => {
  for (const dispose of disposers.splice(0).reverse()) await dispose()
})

async function setup(toolExecution: BotToolExecution) {
  const root = new Context()
  await mountSystemPrompt(root)
  await root.plugin(ToolsService)
  const tools = root.get("tools") as unknown as ToolsService
  tools.setRoot(new NativeToolRegistry())
  const views = createToolViewKeeper()
  await root.plugin(TestBotService, views)
  await root.plugin(TestPtcRuntime)
  const host = {
    bash: definition("bash", "host"),
    ask: definition("ask", "host"),
    team: definition("team_task", "host"),
  }
  for (const tool of Object.values(host)) tools.register(tool)
  const workspace = new AgentTools()
  tools.include(workspace.entries)
  const workspaceGmail = definition("gmail_search", "a Workspace")
  workspace.register(workspaceGmail, () => false)

  const presetKey = {}
  const preset = createScope(root, presetKey)
  disposers.push(() => preset.dispose())
  await preset.ctx.fiber.await()
  const own = { bash: definition("bash", "preset"), read: definition("read", "preset") }
  const presetTools = scopedTools(preset.ctx)
  for (const tool of Object.values(own)) presetTools.register(tool)
  const botTools = new AgentTools()
  presetTools.include(botTools.entries)
  views.attachAgentTools("a", "t1", botTools)
  const row = toolExecution === "ptc" ? BotPtcToolRegistry : BotNativeToolRegistry
  await preset.ctx.plugin(row, { botId: "a", token: "t1" })
  await preset.ctx.fiber.await()

  const agent = { id: "session-a" } as LiveAgent
  bindScopeParent(agent, presetKey)
  const scope = createScope(root, agent)
  disposers.push(() => scope.dispose())
  await scope.ctx.fiber.await()
  agent.ctx = scope.ctx
  const agentKey = agent

  const isolation = createIsolation<LiveAgent>({
    presetOf: () => "bot-a",
    sessionOf: () => ({ kind: "bot", botId: "a" }),
    isBot: (botId) => botId === "a",
    registration: () => ({ revision: "r1", hostTools: ["ask"], toolExecution }),
    parentOf: () => undefined,
    globalTools: () => tools.getAll(),
    visibleTools: (live) => views.viewOf(live)?.visible(live),
    offeredTools: (live) => views.offered(live),
    restrict: (live, deny) => scopedTools(live.ctx).restrict({ deny: [...deny] }),
    guard: (live, guard) =>
      scopedTools(live.ctx).guard((execution) =>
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
  views.subscribe(() => isolation.resync())

  const visible = () =>
    (views.viewOf(agent)?.visible(agent) ?? []).map((tool) => tool.description).sort()
  const refusal = (tool: ToolDefinition, program: boolean) =>
    tools.checkGuards({
      name: tool.name,
      definition: tool,
      agent: agentKey,
      ...(program ? { parent: { token: {} } } : {}),
    } as unknown as ToolExecution)?.reason
  const offerLater = (tool: ToolDefinition) => {
    botTools.register(tool, () => true)
    botTools.refresh(agent as never)
  }
  return { host, own, visible, refusal, tools, agentKey, workspaceGmail, offerLater }
}

describe("bot tool isolation on DSH's real tool registries", () => {
  it("lets a run_code program call the preset's tools, even one named like a Host tool", async () => {
    const { own, refusal } = await setup("ptc")
    expect(refusal(own.bash, true)).toBeUndefined()
    expect(refusal(own.read, true)).toBeUndefined()
  })

  it("lets a run_code program call an allowed Host tool and refuses the others", async () => {
    const { host, refusal } = await setup("ptc")
    expect(refusal(host.ask, true)).toBeUndefined()
    expect(refusal(host.team, true)).toBe('"team_task" is a Host tool this bot may not use.')
  })

  it("binds the preset's tools and the allowed Host tools in programs, and hides the rest", async () => {
    const { visible, tools, agentKey } = await setup("ptc")
    expect(visible()).toEqual(["ask of host", "bash of preset", "read of preset"])
    expect(tools.getAll(agentKey).map((tool) => tool.name)).toEqual(["run_code"])
  })

  it("refuses a direct call to a preset tool on a run_code bot", async () => {
    const { own, refusal } = await setup("ptc")
    expect(refusal(own.bash, false)).toBe(
      '"bash" can only be called from inside a run_code program: this bot runs its tools as programs.',
    )
  })

  it("gives a native bot the same tools, called directly", async () => {
    const { host, own, visible, refusal, tools, agentKey } = await setup("native")
    expect(visible()).toEqual(["ask of host", "bash of preset", "read of preset"])
    expect(
      tools
        .getAll(agentKey)
        .map((tool) => tool.description)
        .sort(),
    ).toEqual(["ask of host", "bash of preset", "read of preset"])
    expect(refusal(own.bash, false)).toBeUndefined()
    expect(refusal(host.ask, false)).toBeUndefined()
    expect(refusal(host.team, false)).toBe('"team_task" is a Host tool this bot may not use.')
  })

  for (const toolExecution of ["ptc", "native"] as const) {
    it(`keeps a bot tool named like a hidden Workspace connector tool usable once it is offered (${toolExecution})`, async () => {
      const { visible, refusal, workspaceGmail, offerLater } = await setup(toolExecution)
      const botGmail = definition("gmail_search", "the bot")
      offerLater(botGmail)
      expect(visible()).toContain("gmail_search of the bot")
      expect(refusal(botGmail, toolExecution === "ptc")).toBeUndefined()
      expect(refusal(workspaceGmail, toolExecution === "ptc")).toBe(
        '"gmail_search" is a Host tool this bot may not use.',
      )
    })
  }
})
