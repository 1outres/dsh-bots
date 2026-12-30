import type { BotEnvironment } from "@loutres/dsh-bot-core/capabilities"
import type { ConnectorContext, ConnectorSettingValues } from "@loutres/dsh-connectors/contract"

export interface AndroidBotContext {
  readonly settings: ConnectorSettingValues
  readonly environment: BotEnvironment
  readonly signal: AbortSignal
}

export function botContextOf(context: ConnectorContext): AndroidBotContext {
  return {
    settings: context.settings,
    environment: context.capability("bot.environment"),
    signal: context.signal,
  }
}
