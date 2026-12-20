import { Context, Service } from "@deepseek-ai/cordis"
import { describe, expect, it } from "vitest"
import { SPACE_TOOL_NAMES } from "../src/host/spaces/texts"
import {
  AGENT_BELONGS_TO_BOT,
  ATTACH_AGENT_TOOLS,
  CALL_SPACE_TOOL,
  SPACE_TOOLS_AVAILABLE,
  type SpaceToolCall,
  WATCH_TOOL_AVAILABILITY,
} from "../src/internal"
import BotSpacesTools from "../src/plugins/spaces"
import { agentRunning, TestAgents, TestTools } from "./support/tools"

class FakeBot extends Service {
  readonly calls: string[] = []
  constructor(ctx: Context) {
    super(ctx, "bot")
  }
  [SPACE_TOOLS_AVAILABLE](_botId: string, _token: string, agentId: string, tool: string) {
    return agentId === "main" || (agentId === "task" && tool !== "space_link")
  }
  async [CALL_SPACE_TOOL](botId: string, token: string, request: SpaceToolCall) {
    this.calls.push(
      `${botId} ${token} ${request.agentId} ${request.tool} ${JSON.stringify(request.args)}`,
    )
    return { text: "done" }
  }
  [WATCH_TOOL_AVAILABILITY](_botId: string, _token: string, _listener: () => void) {
    return () => {}
  }
  [AGENT_BELONGS_TO_BOT]() {
    return true
  }
  [ATTACH_AGENT_TOOLS](_botId: string, _token: string, _registry: unknown) {
    return () => {}
  }
}

describe("@loutres/dsh-bot-core/spaces", () => {
  it("registers every space tool for the Agents the bot service offers them to", async () => {
    const root = new Context()
    await root.plugin(FakeBot)
    await root.plugin(TestTools)
    await root.plugin(TestAgents)
    await root.plugin(BotSpacesTools, { botId: "a", token: "t" })
    const tools = root.get("tools") as unknown as TestTools
    const service = root.get("bot") as unknown as FakeBot
    const main = await agentRunning(root, { id: "main" })
    const run = await agentRunning(root, { id: "run" })
    const task = await agentRunning(root, { id: "task" })
    expect(tools.getAll().map((tool) => tool.name)).toEqual([...SPACE_TOOL_NAMES])
    const publish = tools.get("space_publish", main as never)
    expect(publish).toBeDefined()
    expect(tools.get("space_publish", run as never)).toBeUndefined()
    expect(tools.get("space_publish", task as never)).toBeDefined()
    expect(tools.get("space_link", task as never)).toBeUndefined()
    expect(
      await publish?.execute({ space: "demo" }, {
        agent: { id: "main" },
        signal: new AbortController().signal,
      } as never),
    ).toEqual({ text: "done" })
    expect(service.calls).toEqual(['a t main space_publish {"space":"demo"}'])
    await expect(
      publish?.execute({ space: "demo" }, { signal: new AbortController().signal } as never),
    ).rejects.toThrow("requires the calling Agent")
  })
})
