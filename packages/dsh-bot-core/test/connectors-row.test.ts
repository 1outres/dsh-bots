import { Context, Service } from "@deepseek-ai/cordis"
import { describe, expect, it } from "vitest"
import { createConnectorsBackend } from "../src/host/connectors/backend"
import { createConnectorPanel } from "../src/host/connectors/panel"
import { createConnectorToolSurface } from "../src/host/connectors/tools"
import {
  AGENT_BELONGS_TO_BOT,
  ATTACH_AGENT_TOOLS,
  CALL_CONNECTOR_TOOL,
  CONNECTOR_TOOL_AVAILABLE,
  WATCH_CONNECTOR_TOOLS,
  WATCH_TOOL_AVAILABILITY,
} from "../src/internal"
import BotConnectorTools from "../src/plugins/connectors"
import { botSubject } from "../src/shared/connectors"
import { brokerSetup } from "./connectors-support"
import { agentRunning, TestAgents, TestTools } from "./support/tools"

async function backendSetup() {
  const setup = brokerSetup()
  setup.catalog.register(setup.connector)
  await setup.enable(setup.connector, ["b1"])
  const exists = (botId: string) => botId === "b1"
  const backend = createConnectorsBackend({
    ...setup,
    surface: createConnectorToolSurface(setup),
    panel: createConnectorPanel({ ...setup, exists }),
    exists,
    caller: (_botId, token, agentId) =>
      token !== "tok"
        ? { kind: "refused", reason: "stale revision" }
        : { kind: agentId === "main-1" ? "main" : "subagent", sessionId: agentId },
  })
  return { ...setup, backend }
}

const signal = () => new AbortController().signal

describe("connectors backend", () => {
  it("refuses calls of another revision or session, and routes the rest", async () => {
    const { backend } = await backendSetup()
    const request = { agentId: "main-1", name: "mail_echo", args: { text: "hi" } }
    await expect(backend.callTool("b1", "old", request, signal())).rejects.toThrow("stale revision")
    await expect(
      backend.callTool("b1", "tok", { ...request, agentId: "sub" }, signal()),
    ).rejects.toThrow(/Main session/)
    await expect(
      backend.callTool("b1", "tok", { ...request, name: "mail_hidden" }, signal()),
    ).rejects.toThrow(/not available/)
    expect((await backend.callTool("b1", "tok", request, signal())).data).toEqual({
      status: "done",
      result: { echoed: "hi" },
    })
    expect(
      (
        await backend.callTool(
          "b1",
          "tok",
          { ...request, name: "connector_pending_list", args: {} },
          signal(),
        )
      ).data,
    ).toEqual({ actions: [] })
  })

  it("parses permission changes from outside, and offers no decision", async () => {
    const { backend } = await backendSetup()
    expect("answer" in backend).toBe(false)
    await expect(
      backend.setPermission("b1", {
        connectorId: "mail",
        tool: "send",
        permission: "sometimes",
      } as never),
    ).rejects.toThrow(/invalid permission change/)
    await expect(
      backend.setPermission("zz", { connectorId: "mail", tool: "send", permission: "allow" }),
    ).rejects.toThrow(/does not exist/)
    const list = await backend.setPermission("b1", {
      connectorId: "mail",
      tool: "send",
      permission: "allow",
    })
    expect(list.find((entry) => entry.tool === "send")?.effective).toBe("allow")
  })
})

describe("connectors row", () => {
  const botService = (backend: Awaited<ReturnType<typeof backendSetup>>["backend"]) =>
    class extends Service {
      constructor(ctx: Context) {
        super(ctx, "bot")
      }
      [WATCH_CONNECTOR_TOOLS](
        botId: string,
        token: string,
        listener: (tools: readonly { readonly name: string }[]) => void,
      ) {
        return backend.watchTools(botId, token, listener as never)
      }
      [CONNECTOR_TOOL_AVAILABLE](botId: string, token: string, agentId: string, name: string) {
        return backend.toolAvailable(botId, token, agentId, name)
      }
      [CALL_CONNECTOR_TOOL](
        botId: string,
        token: string,
        request: { agentId: string; name: string; args: unknown },
        signal: AbortSignal,
      ) {
        return backend.callTool(botId, token, request as never, signal)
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

  it("registers the bot's tools, follows changes and passes calls with its token", async () => {
    const { backend, permissions } = await backendSetup()
    const root = new Context()
    await root.plugin(botService(backend))
    await root.plugin(TestTools)
    await root.plugin(TestAgents)
    const plugin = root.plugin(BotConnectorTools, { botId: "b1", token: "tok" })
    await plugin
    const tools = root.get("tools") as unknown as TestTools
    const main = await agentRunning(root, { id: "main-1" })
    expect(tools.getAll().map((tool) => tool.name)).toEqual([
      "mail_echo",
      "mail_send",
      "connector_pending_list",
      "connector_pending_cancel",
    ])
    const echo = tools.get("mail_echo", main as never)
    const result = await echo?.execute({ text: "hi" }, {
      agent: { id: "main-1" },
      signal: signal(),
    } as never)
    expect(result).toMatchObject({ data: { status: "done" } })
    await permissions.set(botSubject("b1"), {
      connectorId: "mail",
      tool: "echo",
      permission: "disallow",
    })
    expect(tools.getAll().some((tool) => tool.name === "mail_echo")).toBe(false)
    await plugin.dispose()
    expect(tools.getAll()).toEqual([])
  })
})
