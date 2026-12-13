import { Context, Service } from "@deepseek-ai/cordis"
import type { Agent } from "@deepseek-ai/dsh-agent"
import type { ToolDefinition } from "@deepseek-ai/dsh-tools"
import { describe, expect, it } from "vitest"
import { botAgentTools } from "../src/agent-tools"
import { ATTACH_AGENT_TOOLS, WATCH_TOOL_AVAILABILITY } from "../src/internal"
import { agentCreated, TestAgents, TestTools } from "./support/tools"

const probe: ToolDefinition = {
  name: "probe",
  description: "probe",
  parameters: {},
  output: { schema: {}, render: () => [] },
  execute: async () => null,
} as never

interface AttachedTools {
  readonly botId: string
  readonly token: string
  readonly registry: { offered(agent: object): readonly ToolDefinition[] }
}

const attached = new Set<AttachedTools>()

class FakeBot extends Service {
  constructor(ctx: Context) {
    super(ctx, "bot")
  }
  [WATCH_TOOL_AVAILABILITY](_botId: string, _token: string, _listener: () => void) {
    return () => {}
  }
  [ATTACH_AGENT_TOOLS](botId: string, token: string, registry: AttachedTools["registry"]) {
    const entry = { botId, token, registry }
    attached.add(entry)
    return () => {
      attached.delete(entry)
    }
  }
}

async function host() {
  const root = new Context()
  await root.plugin(FakeBot)
  await root.plugin(TestTools)
  await root.plugin(TestAgents)
  const agents = root.get("agents") as unknown as TestAgents
  const tools = root.get("tools") as unknown as TestTools
  return { root, agents, tools }
}

describe("the tools botAgentTools offers", () => {
  it("reaches an Agent that is already live when the row mounts", async () => {
    const { root, agents, tools } = await host()
    const main = agents.add({ id: "main" } as Agent)
    const mounted = botAgentTools(root, "a", "t")
    mounted.tools.register(probe, (agent) => agent.id === "main")
    expect(tools.get("probe", main as never)?.name).toBe("probe")
    mounted.dispose()
  })

  it("reaches a fresh Agent when it is created, before its first turn", async () => {
    const { root, agents, tools } = await host()
    const mounted = botAgentTools(root, "a", "t")
    mounted.tools.register(probe, (agent) => agent.id === "main")
    const main = agents.add({ id: "main" } as Agent)
    await agentCreated(root, main)
    expect(tools.get("probe", main as never)?.name).toBe("probe")
    mounted.dispose()
  })

  it("reaches an Agent whose preset is selected after the row mounted", async () => {
    const { root, agents, tools } = await host()
    const mounted = botAgentTools(root, "a", "t")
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
    const mounted = botAgentTools(root, "a", "t")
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
    const mounted = botAgentTools(root, "a", "t")
    mounted.tools.register(probe, () => {
      throw new Error("availability exploded")
    })
    const main = agents.add({ id: "main" } as Agent)
    await expect(agentCreated(root, main)).resolves.toBe(main)
    expect(tools.get("probe", main as never)).toBeUndefined()
    mounted.dispose()
  })

  it("hands its tools to the bot service for the revision, so the Host knows what the bot offers each Agent", async () => {
    const { root, agents } = await host()
    const main = agents.add({ id: "main" } as Agent)
    const mounted = botAgentTools(root, "a", "t")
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
