import type { Context } from "@deepseek-ai/cordis"
import { type ScopeKey, scopeOf, scopeParentOf } from "@deepseek-ai/dsh-scope"
import type { ToolDefinition } from "@deepseek-ai/dsh-tools"
import { BOT_SERVICE, botOf } from "./contract"
import { ATTACH_TOOL_VIEW, type AttachToolView, type ToolViewAgent } from "./internal"

export interface ToolViewRow {
  readonly botId: string
  readonly token: string
}

export function attachToolView(
  ctx: Context,
  row: ToolViewRow,
  visible: (agentScope: ScopeKey) => readonly ToolDefinition[],
): void {
  const presetScope = scopeOf(ctx)
  if (presetScope === undefined) {
    throw new Error(`the tool registry of bot "${row.botId}" is not inside a preset scope`)
  }
  const agentScopeOf = (agent: ToolViewAgent): ScopeKey => {
    const scope = scopeOf(agent.ctx as Context)
    if (scope === undefined) throw new Error("the Agent has no tool scope")
    return scope
  }
  ctx.effect(() => {
    const bot = botOf(ctx)
    const attach: unknown = Reflect.get(bot, ATTACH_TOOL_VIEW)
    if (typeof attach !== "function") {
      throw new Error(`the "${BOT_SERVICE}" service cannot take a bot's tool view`)
    }
    return (attach as AttachToolView).call(bot, row.botId, row.token, {
      owns: (agent) => scopeParentOf(agentScopeOf(agent)) === presetScope,
      visible: (agent) => visible(agentScopeOf(agent)),
      shared: () => visible(presetScope),
    })
  }, `bot-core: tool view of bot "${row.botId}"`)
}
