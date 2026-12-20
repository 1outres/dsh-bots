import type { Context } from "@deepseek-ai/cordis"
import type { Agent } from "@deepseek-ai/dsh-agent"
import type { SessionId } from "@deepseek-ai/dsh-session"
import { BOT_SERVICE, botOf } from "./contract"
import { AgentTools } from "./host/tools/agent-tools"
import {
  AGENT_BELONGS_TO_BOT,
  type AgentBelongsToBot,
  ATTACH_AGENT_TOOLS,
  type AttachAgentTools,
  type ToolAvailabilitySource,
  WATCH_TOOL_AVAILABILITY,
  type WatchToolAvailability,
} from "./internal"

export interface MountedAgentTools {
  readonly tools: AgentTools
  dispose(): void
}

interface PresetEvents {
  on(name: "agent-preset/selected", listener: (sessionId: SessionId) => void): () => void
}

const presetEventsOf = (ctx: Context): PresetEvents => ctx.events as PresetEvents

export type AgentToolsChanges = (listener: () => void) => () => void

export function agentTools(
  ctx: Context,
  changes: AgentToolsChanges | undefined,
  owns: (agent: Agent) => boolean,
): MountedAgentTools {
  const tools = new AgentTools()
  const refresh = (agent: Agent) => {
    if (!owns(agent)) return
    try {
      tools.refresh(agent)
    } catch (error) {
      ctx.logger.warn(`bot-core: could not update the tools of Agent "${agent.id}": %o`, error)
    }
  }
  const refreshAll = () => {
    for (const agent of ctx.agents.list()) refresh(agent)
  }
  const offs = [
    ctx.tools.include(tools.entries),
    ctx.on("agent/created", ({ agent }) => {
      refresh(agent)
      return undefined
    }),
    presetEventsOf(ctx).on("agent-preset/selected", (sessionId) => {
      const agent = ctx.agents.get(sessionId)
      if (agent !== undefined) refresh(agent)
    }),
    ctx.on("agent/status", ({ agent, status }) => {
      if (status === "running") refresh(agent)
    }),
    ctx.on("agent/disposed", ({ agent }) => {
      tools.forget(agent)
    }),
    ...(changes === undefined ? [] : [changes(refreshAll)]),
  ]
  refreshAll()
  return {
    tools,
    dispose() {
      for (const off of offs.splice(0).reverse()) off()
    },
  }
}

export function botAgentTools(
  ctx: Context,
  botId: string,
  token: string,
  sources: readonly ToolAvailabilitySource[],
): MountedAgentTools {
  const bot = botOf(ctx)
  const watch: unknown = Reflect.get(bot, WATCH_TOOL_AVAILABILITY)
  if (typeof watch !== "function") {
    throw new Error(`the "${BOT_SERVICE}" service cannot watch a bot's tool availability`)
  }
  const attach: unknown = Reflect.get(bot, ATTACH_AGENT_TOOLS)
  if (typeof attach !== "function") {
    throw new Error(`the "${BOT_SERVICE}" service cannot take a bot's Agent tools`)
  }
  const belongs: unknown = Reflect.get(bot, AGENT_BELONGS_TO_BOT)
  if (typeof belongs !== "function") {
    throw new Error(`the "${BOT_SERVICE}" service cannot tell whether an Agent belongs to a bot`)
  }
  const mounted = agentTools(
    ctx,
    (listener) => (watch as WatchToolAvailability).call(bot, botId, token, listener, sources),
    (agent) => (belongs as AgentBelongsToBot).call(bot, botId, agent.id),
  )
  const detach = (attach as AttachAgentTools).call(bot, botId, token, mounted.tools)
  return {
    tools: mounted.tools,
    dispose() {
      detach()
      mounted.dispose()
    },
  }
}
