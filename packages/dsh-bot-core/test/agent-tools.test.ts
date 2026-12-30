import { Context, Service } from "@deepseek-ai/cordis"
import type { Agent } from "@deepseek-ai/dsh-agent"
import type { ToolDefinition } from "@deepseek-ai/dsh-tools"
import { describe, expect, it } from "vitest"
import { botAgentTools } from "../src/agent-tools"
import { AgentTools } from "../src/host/tools/agent-tools"
import {
  AGENT_BELONGS_TO_BOT,
  ATTACH_AGENT_TOOLS,
  type ToolAvailabilitySource,
  WATCH_TOOL_AVAILABILITY,
} from "../src/internal"
import { agentCreated, TestAgents, TestTools } from "./support/tools"

const probe: ToolDefinition = {
  name: "probe",
  description: "probe",
  parameters: {},
  output: { schema: {}, render: () => [] },
  execute: async () => null,
} as never

const named = (name: string): ToolDefinition =>
  ({
    ...probe,
    name,
    description: name,
  }) as never

interface AttachedTools {
  readonly botId: string
  readonly token: string
  readonly registry: { offered(agent: object): readonly ToolDefinition[] }
}

const attached = new Set<AttachedTools>()

interface WatchedAvailability {
  readonly botId: string
  readonly token: string
  readonly sources: readonly ToolAvailabilitySource[]
}

const watched: WatchedAvailability[] = []

class FakeBot extends Service {
  readonly listeners = new Set<() => void>()
  owner: (botId: string, agentId: string) => boolean = () => true

  constructor(ctx: Context) {
    super(ctx, "bot")
  }
  [WATCH_TOOL_AVAILABILITY](
    botId: string,
    token: string,
    listener: () => void,
    sources: readonly ToolAvailabilitySource[],
  ) {
    watched.push({ botId, token, sources })
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
  [AGENT_BELONGS_TO_BOT](botId: string, agentId: string) {
    return this.owner(botId, agentId)
  }
  [ATTACH_AGENT_TOOLS](botId: string, token: string, registry: AttachedTools["registry"]) {
    const entry = { botId, token, registry }
    attached.add(entry)
    return () => {
      attached.delete(entry)
    }
  }
  notify() {
    for (const listener of [...this.listeners]) listener()
  }
}

async function host() {
  const root = new Context()
  await root.plugin(FakeBot)
  await root.plugin(TestTools)
  await root.plugin(TestAgents)
  const agents = root.get("agents") as unknown as TestAgents
  const tools = root.get("tools") as unknown as TestTools
  const bot = root.get("bot") as unknown as FakeBot
  return { root, agents, tools, bot }
}

describe("the tools botAgentTools offers", () => {
  it("reaches an Agent that is already live when the row mounts", async () => {
    const { root, agents, tools } = await host()
    const main = agents.add({ id: "main" } as Agent)
    const mounted = botAgentTools(root, "a", "t", ["registry"])
    mounted.tools.register(probe, (agent) => agent.id === "main")
    expect(tools.get("probe", main as never)?.name).toBe("probe")
    mounted.dispose()
  })

  it("reaches a fresh Agent when it is created, before its first turn", async () => {
    const { root, agents, tools } = await host()
    const mounted = botAgentTools(root, "a", "t", ["registry"])
    mounted.tools.register(probe, (agent) => agent.id === "main")
    const main = agents.add({ id: "main" } as Agent)
    await agentCreated(root, main)
    expect(tools.get("probe", main as never)?.name).toBe("probe")
    mounted.dispose()
  })

  it("reaches an Agent whose preset is selected after the row mounted", async () => {
    const { root, agents, tools } = await host()
    const mounted = botAgentTools(root, "a", "t", ["registry"])
    let offered = false
    mounted.tools.register(probe, () => offered)
    const main = agents.add({ id: "main" } as Agent)
    await agentCreated(root, main)
    expect(tools.get("probe", main as never)).toBeUndefined()
    offered = true
    await root.serial("agent-preset/selected" as never, "main" as never, "bot-a" as never)
    expect(tools.get("probe", main as never)?.name).toBe("probe")
    mounted.dispose()
  })

  it("reaches an Agent at the start of each turn", async () => {
    const { root, agents, tools } = await host()
    const mounted = botAgentTools(root, "a", "t", ["registry"])
    let offered = false
    mounted.tools.register(probe, () => offered)
    const main = agents.add({ id: "main" } as Agent)
    await agentCreated(root, main)
    offered = true
    await root.serial("agent/status" as never, { agent: main, status: "running" } as never)
    expect(tools.get("probe", main as never)?.name).toBe("probe")
    mounted.dispose()
  })

  it("keeps Agent creation working when a tool's availability throws", async () => {
    const { root, agents, tools } = await host()
    const mounted = botAgentTools(root, "a", "t", ["registry"])
    mounted.tools.register(probe, () => {
      throw new Error("availability exploded")
    })
    const main = agents.add({ id: "main" } as Agent)
    await expect(agentCreated(root, main)).resolves.toBe(main)
    expect(tools.get("probe", main as never)).toBeUndefined()
    mounted.dispose()
  })

  it("offers its tools only to Agents of its bot", async () => {
    const { root, agents, tools, bot } = await host()
    bot.owner = (botId, agentId) => botId === "a" && agentId === "mine"
    const mine = agents.add({ id: "mine" } as Agent)
    const other = agents.add({ id: "other" } as Agent)
    const mounted = botAgentTools(root, "a", "t", ["registry"])
    mounted.tools.register(probe, () => true)
    expect(tools.get("probe", mine as never)?.name).toBe("probe")
    expect(tools.get("probe", other as never)).toBeUndefined()
    mounted.dispose()
  })

  it("does not give tools to an Agent of another bot when it is created", async () => {
    const { root, agents, tools, bot } = await host()
    bot.owner = (_botId, agentId) => agentId === "mine"
    const mounted = botAgentTools(root, "a", "t", ["registry"])
    mounted.tools.register(probe, () => true)
    const other = agents.add({ id: "other" } as Agent)
    await agentCreated(root, other)
    expect(tools.get("probe", other as never)).toBeUndefined()
    const mine = agents.add({ id: "mine" } as Agent)
    await agentCreated(root, mine)
    expect(tools.get("probe", mine as never)?.name).toBe("probe")
    mounted.dispose()
  })

  it("adds tools to an Agent that becomes owned after a changes notification", async () => {
    const { root, agents, tools, bot } = await host()
    let owned = false
    bot.owner = (_botId, agentId) => owned && agentId === "main"
    const main = agents.add({ id: "main" } as Agent)
    const mounted = botAgentTools(root, "a", "t", ["registry"])
    mounted.tools.register(probe, () => true)
    expect(tools.get("probe", main as never)).toBeUndefined()
    owned = true
    bot.notify()
    expect(tools.get("probe", main as never)?.name).toBe("probe")
    mounted.dispose()
  })

  it("watches only the tool availability sources it is given", async () => {
    const { root } = await host()
    watched.length = 0
    const mounted = botAgentTools(root, "a", "t", ["registry", "feedback"])
    expect(watched).toEqual([{ botId: "a", token: "t", sources: ["registry", "feedback"] }])
    mounted.dispose()
  })

  it("hands its tools to the bot service for the revision, so the Host knows what the bot offers each Agent", async () => {
    const { root, agents } = await host()
    const main = agents.add({ id: "main" } as Agent)
    const mounted = botAgentTools(root, "a", "t", ["registry"])
    mounted.tools.register(probe, () => true)
    mounted.tools.refresh(main)
    const [entry] = [...attached]
    expect(entry?.botId).toBe("a")
    expect(entry?.token).toBe("t")
    expect(entry?.registry.offered(main).map((tool) => tool.name)).toEqual(["probe"])
    mounted.dispose()
    expect(attached.size).toBe(0)
  })
})

describe("AgentTools batches", () => {
  it("evaluates availability once at the end of a batch", () => {
    const tools = new AgentTools()
    const agent = { id: "main" } as Agent
    let calls = 0
    tools.register(probe, () => {
      calls += 1
      return true
    })
    tools.refresh(agent)
    calls = 0
    tools.batch(() => {
      tools.register(named("first"), () => true)
      tools.register(named("second"), () => true)
      expect(calls).toBe(0)
    })
    expect(calls).toBe(1)
    expect(tools.offered(agent).map((tool) => tool.name)).toEqual(["probe", "first", "second"])
  })

  it("evaluates availability once at the end of nested batches", () => {
    const tools = new AgentTools()
    const agent = { id: "main" } as Agent
    let calls = 0
    tools.register(probe, () => {
      calls += 1
      return true
    })
    tools.refresh(agent)
    calls = 0
    tools.batch(() => {
      tools.register(named("first"), () => true)
      tools.batch(() => {
        tools.register(named("second"), () => true)
        expect(calls).toBe(0)
      })
      expect(calls).toBe(0)
    })
    expect(calls).toBe(1)
    expect(tools.offered(agent).map((tool) => tool.name)).toEqual(["probe", "first", "second"])
  })
})

describe("AgentTools groups", () => {
  it("evaluates a group once for each refresh of an Agent, however many tools it holds", () => {
    const tools = new AgentTools()
    const agent = { id: "main" } as Agent
    const definitions = Array.from({ length: 100 }, (_, index) => named(`tool-${index}`))
    let calls = 0
    tools.registerGroup(definitions, () => {
      calls += 1
      return new Set(definitions.map((definition) => definition.name))
    })
    tools.refresh(agent)
    expect(calls).toBe(1)
    expect(tools.offered(agent).map((tool) => tool.name)).toEqual(
      definitions.map((definition) => definition.name),
    )
    tools.refresh(agent)
    expect(calls).toBe(2)
  })

  it("offers the names the group returns next to the tools with their own availability", () => {
    const tools = new AgentTools()
    const agent = { id: "main" } as Agent
    tools.register(named("first"), () => true)
    tools.registerGroup([named("hidden"), named("shown")], () => new Set(["shown"]))
    tools.register(named("last"), () => true)
    tools.refresh(agent)
    expect(tools.offered(agent).map((tool) => tool.name)).toEqual(["first", "shown", "last"])
  })

  it("evaluates a group once at the end of a batch", () => {
    const tools = new AgentTools()
    const agent = { id: "main" } as Agent
    tools.register(named("existing"), () => true)
    tools.refresh(agent)
    let calls = 0
    tools.batch(() => {
      tools.registerGroup([named("a"), named("b")], () => {
        calls += 1
        return new Set(["a", "b"])
      })
      expect(calls).toBe(0)
    })
    expect(calls).toBe(1)
    expect(tools.offered(agent).map((tool) => tool.name)).toEqual(["existing", "a", "b"])
  })

  it("removes a group's tools and refreshes when its disposer is called", () => {
    const tools = new AgentTools()
    const agent = { id: "main" } as Agent
    const group = tools.registerGroup([named("a"), named("b")], () => new Set(["a", "b"]))
    tools.refresh(agent)
    expect(tools.offered(agent).map((tool) => tool.name)).toEqual(["a", "b"])
    group.dispose()
    expect(tools.offered(agent)).toEqual([])
  })

  it("keeps the unchanged tools of a group when others are replaced, removed or added", () => {
    const tools = new AgentTools()
    const agent = { id: "main" } as Agent
    const kept = named("kept")
    const changed = named("changed")
    const names = new Set(["kept", "changed", "gone", "added"])
    let calls = 0
    const group = tools.registerGroup([kept, changed, named("gone")], () => {
      calls += 1
      return names
    })
    tools.refresh(agent)
    calls = 0
    const next = named("changed")
    group.replace([kept, next, named("added")])
    expect(calls).toBe(1)
    const offered = new Map(tools.offered(agent).map((tool) => [tool.name, tool]))
    expect([...offered.keys()].sort()).toEqual(["added", "changed", "kept"])
    expect(offered.get("kept")).toBe(kept)
    expect(offered.get("changed")).toBe(next)
  })

  it("does nothing when a group is replaced with the same tools", () => {
    const tools = new AgentTools()
    const agent = { id: "main" } as Agent
    const definitions = [named("a"), named("b")]
    let calls = 0
    const group = tools.registerGroup(definitions, () => {
      calls += 1
      return new Set(["a", "b"])
    })
    tools.refresh(agent)
    group.replace([...definitions])
    expect(calls).toBe(1)
  })

  it("frees the names a group drops and refuses the names others hold", () => {
    const tools = new AgentTools()
    tools.register(named("probe"), () => true)
    const a = named("a")
    const group = tools.registerGroup([a, named("b")], () => new Set(["a", "b"]))
    expect(() => group.replace([a, named("probe")])).toThrow('tool "probe" is already offered here')
    expect(tools.entries.get("a")).toBe(a)
    expect(tools.entries.get("b")?.name).toBe("b")
    group.replace([a])
    expect(() => tools.register(named("b"), () => true)).not.toThrow()
  })

  it("refuses to replace the tools of a disposed group", () => {
    const tools = new AgentTools()
    const group = tools.registerGroup([named("a")], () => new Set(["a"]))
    group.dispose()
    expect(() => group.replace([named("b")])).toThrow("this tool group is disposed")
    expect(tools.entries.getAll()).toEqual([])
  })

  it("refuses a group whose tool name is already offered", () => {
    const tools = new AgentTools()
    tools.register(named("probe"), () => true)
    expect(() => tools.registerGroup([named("probe")], () => new Set())).toThrow(
      'tool "probe" is already offered here',
    )
  })
})
