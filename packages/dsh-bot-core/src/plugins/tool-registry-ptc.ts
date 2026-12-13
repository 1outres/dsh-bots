import type { Context } from "@deepseek-ai/cordis"
import { PtcToolRegistry } from "@deepseek-ai/dsh-tool-registry-ptc"
import { RUN_CODE_NAME } from "@deepseek-ai/dsh-tools"
import z from "@deepseek-ai/schemastery"
import { BOT_SERVICE } from "../contract"
import { attachToolView, type ToolViewRow } from "../tool-view"

export type Config = ToolViewRow

export default class BotPtcToolRegistry {
  static inject = [BOT_SERVICE, "tools", "systemPrompt", "ptcRuntime"]
  static Config: z<Config> = z.object({
    botId: z.string().required().description("The bot whose preset holds this row."),
    token: z.string().required().description("Token of the preset revision holding this row."),
  }) as z<Config>

  constructor(ctx: Context, config: Config) {
    const registry = new PtcToolRegistry(ctx, { name: RUN_CODE_NAME, host: "bound" })
    registry.mountRoot()
    attachToolView(ctx, config, (agentScope) => registry.bindings(agentScope))
  }
}
