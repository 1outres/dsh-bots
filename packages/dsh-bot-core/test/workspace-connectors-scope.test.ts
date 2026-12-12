import { Context } from "@deepseek-ai/cordis"
import { createScope } from "@deepseek-ai/dsh-scope"
import { type ToolDefinition, ToolsService } from "@deepseek-ai/dsh-tools"
import { NativeToolRegistry } from "@deepseek-ai/dsh-tools/pipeline"
import { describe, expect, it } from "vitest"
import { AgentTools } from "../src/host/tools/agent-tools"
import { registerWorkspaceConnectorTools } from "../src/host/workspace-connectors/tools"
import { mountSystemPrompt } from "./support/prompt"

const OUTPUT = {
  schema: { type: "object", properties: { text: { type: "string" } } },
  render: () => [],
} as unknown as ToolDefinition["output"]

describe("Workspace connector tools on DSH's real tool registry", () => {
  it("live beside a bot's tool of the same name, which its scope sees instead", async () => {
    const root = new Context()
    await mountSystemPrompt(root)
    await root.plugin(ToolsService)
    const tools = root.get("tools") as unknown as ToolsService
    tools.setRoot(new NativeToolRegistry())
    const offer = {
      name: "wiki_search",
      description: "Search the wiki. (Wiki)",
      parameters: { type: "object", properties: {} },
      route: { kind: "connector", connectorId: "wiki", tool: "search" },
    } as const
    const registry = new AgentTools()
    const include = root.tools.include(registry.entries)
    const off = registerWorkspaceConnectorTools(
      registry,
      { offers: () => [offer], subscribe: () => () => {} },
      { available: () => true, call: async () => ({ text: "host", data: null }) },
    )
    const agent = { id: "session-main" }
    registry.refresh(agent as never)
    const scope = createScope(root, agent)
    await scope.ctx.fiber.await()
    const scoped = scope.ctx.get("tools") as unknown as ToolsService
    const bots = {
      name: "wiki_search",
      description: "Search the wiki as the bot.",
      parameters: {},
      output: OUTPUT,
      execute: async () => ({ text: "bot" }),
    } as unknown as ToolDefinition
    expect(() => scoped.register(bots)).not.toThrow()
    expect(tools.getAll(agent).find((tool) => tool.name === "wiki_search")?.description).toBe(
      "Search the wiki as the bot.",
    )
    expect(tools.getAll().find((tool) => tool.name === "wiki_search")?.description).toBe(
      "Search the wiki. (Wiki)",
    )
    off()
    expect(tools.getAll().some((tool) => tool.name === "wiki_search")).toBe(false)
    expect(tools.getAll(agent).some((tool) => tool.name === "wiki_search")).toBe(true)
    await scope.dispose()
    include()
  })
})
