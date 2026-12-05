import { Context } from "@deepseek-ai/cordis"
import { createScope } from "@deepseek-ai/dsh-scope"
import { SystemPrompt } from "@deepseek-ai/dsh-system-prompt"
import { type ToolDefinition, ToolsService } from "@deepseek-ai/dsh-tools"
import { describe, expect, it } from "vitest"
import { registerWorkspaceConnectorTools } from "../src/host/workspace-connectors/tools"

const OUTPUT = {
  schema: { type: "object", properties: { text: { type: "string" } } },
  render: () => [],
} as unknown as ToolDefinition["output"]

describe("Workspace connector tools on DSH's real tool registry", () => {
  it("live beside a bot's tool of the same name, which its scope sees instead", async () => {
    const root = new Context()
    await root.plugin(SystemPrompt)
    await root.plugin(ToolsService)
    const tools = root.get("tools") as unknown as ToolsService
    const offer = {
      name: "wiki_search",
      description: "Search the wiki. (Wiki)",
      parameters: { type: "object", properties: {} },
      route: { kind: "connector", connectorId: "wiki", tool: "search" },
    } as const
    const off = registerWorkspaceConnectorTools(
      tools,
      { offers: () => [offer], subscribe: () => () => {} },
      { available: () => true, call: async () => ({ text: "host", data: null }) },
    )
    const key = {}
    const scope = createScope(root, key)
    await scope.ctx.fiber.await()
    const scoped = scope.ctx.get("tools") as unknown as ToolsService
    const bots: ToolDefinition = {
      name: "wiki_search",
      description: "Search the wiki as the bot.",
      parameters: {},
      output: OUTPUT,
      execute: async () => ({ text: "bot" }),
    }
    expect(() => scoped.register(bots)).not.toThrow()
    expect(tools.definitions(key).find((tool) => tool.name === "wiki_search")?.description).toBe(
      "Search the wiki as the bot.",
    )
    expect(tools.definitions().find((tool) => tool.name === "wiki_search")?.description).toBe(
      "Search the wiki. (Wiki)",
    )
    off()
    expect(tools.definitions().some((tool) => tool.name === "wiki_search")).toBe(false)
    expect(tools.definitions(key).some((tool) => tool.name === "wiki_search")).toBe(true)
    await scope.dispose()
  })
})
