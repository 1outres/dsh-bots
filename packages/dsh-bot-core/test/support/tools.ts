import { type Context, Service } from "@deepseek-ai/cordis"
import type { Agent } from "@deepseek-ai/dsh-agent"
import type { ScopeKey } from "@deepseek-ai/dsh-scope"
import type { ToolDefinition, ToolRegistry } from "@deepseek-ai/dsh-tools"
import { NativeToolRegistry } from "@deepseek-ai/dsh-tools/pipeline"

export class TestTools extends Service implements ToolRegistry {
  private readonly registry = new NativeToolRegistry()

  constructor(ctx: Context) {
    super(ctx, "tools")
  }

  register(tool: ToolDefinition): () => void {
    return this.registry.register(tool)
  }

  include(registry: Pick<ToolRegistry, "get" | "getAll">): () => void {
    return this.registry.include(registry)
  }

  get(name: string, scope?: ScopeKey): ToolDefinition | undefined {
    return this.registry.get(name, scope)
  }

  getAll(scope?: ScopeKey): readonly ToolDefinition[] {
    return this.registry.getAll(scope)
  }
}

export class TestAgents extends Service {
  private readonly agents = new Map<string, Agent>()

  constructor(ctx: Context) {
    super(ctx, "agents")
  }

  list(): Agent[] {
    return [...this.agents.values()]
  }

  get(id: string): Agent | undefined {
    return this.agents.get(id)
  }

  add(agent: Agent): Agent {
    this.agents.set(agent.id, agent)
    return agent
  }
}

export async function agentRunning<A extends { id: string }>(ctx: Context, agent: A): Promise<A> {
  await ctx.serial("agent/status" as never, { agent, status: "running" } as never)
  return agent
}

export async function agentCreated<A extends { id: string }>(ctx: Context, agent: A): Promise<A> {
  await ctx.serial("agent/created" as never, { agent } as never)
  return agent
}
