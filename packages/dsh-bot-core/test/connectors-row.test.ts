import { Context, Service } from "@deepseek-ai/cordis"
import type { Agent } from "@deepseek-ai/dsh-agent"
import { describe, expect, it } from "vitest"
import {
  AGENT_BELONGS_TO_BOT,
  ATTACH_AGENT_TOOLS,
  CALL_CONNECTOR_TOOL,
  CONNECTOR_TOOLS_AVAILABLE,
  type ConnectorToolDescription,
  type ConnectorToolRequest,
  type ConnectorToolResponse,
  WATCH_CONNECTOR_TOOLS,
  WATCH_TOOL_AVAILABILITY,
} from "../src/internal"
import BotConnectorTools from "../src/plugins/connectors"
import { agentCreated, TestAgents, TestTools } from "./support/tools"

const DESCRIPTIONS: readonly ConnectorToolDescription[] = Array.from(
  { length: 100 },
  (_, index) => ({
    name: `mail_tool_${index}`,
    description: `Tool ${index}.`,
    parameters: { type: "object", properties: {} },
  }),
)

class FakeBot extends Service {
  availableCalls = 0
  availableAgent: string | undefined

  constructor(ctx: Context) {
    super(ctx, "bot")
  }

  [CONNECTOR_TOOLS_AVAILABLE](
    _botId: string,
    _token: string,
    agentId: string,
  ): ReadonlySet<string> {
    this.availableCalls += 1
    this.availableAgent = agentId
    return new Set(DESCRIPTIONS.map((description) => description.name))
  }

  [WATCH_CONNECTOR_TOOLS](
    _botId: string,
    _token: string,
    listener: (tools: readonly ConnectorToolDescription[]) => void,
  ) {
    listener(DESCRIPTIONS)
    return () => {}
  }

  [CALL_CONNECTOR_TOOL](
    _botId: string,
    _token: string,
    _request: ConnectorToolRequest,
    _signal: AbortSignal,
  ): Promise<ConnectorToolResponse> {
    return Promise.resolve({ text: "ok", data: null })
  }

  [WATCH_TOOL_AVAILABILITY]() {
    return () => {}
  }

  [AGENT_BELONGS_TO_BOT]() {
    return true
  }

  [ATTACH_AGENT_TOOLS]() {
    return () => {}
  }
}

describe("@loutres/dsh-bot-core/connectors", () => {
  it("decides all of a bot's connector tools once for each refresh of an Agent", async () => {
    const root = new Context()
    await root.plugin(FakeBot)
    await root.plugin(TestTools)
    await root.plugin(TestAgents)
    await root.plugin(BotConnectorTools, { botId: "a", token: "t" })
    const agents = root.get("agents") as unknown as TestAgents
    const tools = root.get("tools") as unknown as TestTools
    const bot = root.get("bot") as unknown as FakeBot
    const main = { id: "main" } as Agent
    agents.add(main)
    await agentCreated(root, main)
    expect(bot.availableCalls).toBe(1)
    expect(bot.availableAgent).toBe("main")
    expect(tools.get("mail_tool_0", main as never)?.name).toBe("mail_tool_0")
    expect(tools.get("mail_tool_99", main as never)?.name).toBe("mail_tool_99")
  })
})
