import { Context, Service } from "@deepseek-ai/cordis"
import { type AgentFactory, AgentRegistry } from "@deepseek-ai/dsh-agent"
import { describe, expect, it } from "vitest"
import { type SeededAgentServices, startSeededAgent } from "../src/host/skills/seeded-agent"

const events = [
  { type: "turn/start", seq: 0 },
  { type: "turn/end", seq: 1 },
]

const request = {
  sessionId: "review-1",
  meta: {
    cwd: "/home/bot/workspace",
    agentPreset: "bot-a",
    parentSession: "main-1",
    origin: "subagent" as const,
  },
  seed: events,
  agentOptions: { provider: "p", model: "m" },
  setup: async () => {},
}

class Projections extends Service {
  constructor(ctx: Context) {
    super(ctx, "sessionProjections")
  }
  async register() {
    return { stateOf: () => undefined }
  }
}

async function setup() {
  const ctx = new Context()
  await ctx.plugin(Projections)
  await ctx.plugin(AgentRegistry)
  const agents = ctx.get("agents") as AgentRegistry
  const started: unknown[] = []
  const created: unknown[] = []
  const factory = {
    start: async (_owner: Context, start: unknown) => {
      started.push(start)
      return { agent: { id: "review-1" }, dispose: async () => {} }
    },
  }
  agents.setFactory(factory as unknown as AgentFactory)
  const data = { header: { id: "review-1" }, close: async () => {} }
  const services = {
    agents,
    sessionData: {
      create: async (...args: unknown[]) => {
        created.push(args)
        return data
      },
    },
  } as unknown as SeededAgentServices<() => Promise<void>, unknown>
  return { agents, services, started, created, data }
}

describe("an Agent that starts with the history of another session", () => {
  it("is refused by DSH's own agents.create()", async () => {
    const { agents } = await setup()
    const seeded = { sessionId: "review-1", seed: events, inheritedEventCount: events.length }
    await expect(agents.create(seeded as never)).rejects.toMatchObject({
      code: "AGENT_INVALID_OPTIONS",
    })
  })

  it("gets its session data with the inherited events, then runs on that data", async () => {
    const { services, started, created, data } = await setup()
    await expect(startSeededAgent(services, request)).resolves.toMatchObject({
      agent: { id: "review-1" },
    })
    expect(created).toEqual([
      ["review-1", { ...request.meta, isSeeded: true }, { seed: events, inheritedEventCount: 2 }],
    ])
    expect(started).toEqual([
      { kind: "data", data, agentOptions: request.agentOptions, setup: request.setup },
    ])
  })
})
