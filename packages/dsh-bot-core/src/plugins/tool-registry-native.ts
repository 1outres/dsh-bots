import type { Context } from "@deepseek-ai/cordis"
import { NativeToolRegistry } from "@deepseek-ai/dsh-tools/pipeline"
import z from "@deepseek-ai/schemastery"
import { BOT_SERVICE } from "../contract"
import { attachToolView, type ToolViewRow } from "../tool-view"

export type Config = ToolViewRow

export default class BotNativeToolRegistry {
  static inject = [BOT_SERVICE, "tools"]
  static Config: z<Config> = z.object({
    botId: z.string().required().description("The bot whose preset holds this row."),
    token: z.string().required().description("Token of the preset revision holding this row."),
  }) as z<Config>

  constructor(ctx: Context, config: Config) {
    const registry = new NativeToolRegistry()
    ctx.effect(
      () => ctx.tools.setRoot(registry),
      `bot-core: tool registry of bot "${config.botId}"`,
    )
    attachToolView(ctx, config, (agentScope) => registry.getAll(agentScope))
  }
}
