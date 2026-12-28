import type { BotEnvironment, BotVaultAccess } from "@loutres/dsh-bot-core/capabilities"
import type {
  ConnectorContext,
  ConnectorRun,
  ConnectorSettingValues,
  ConnectorTrigger,
  ImageAdmission,
  ImageInput,
} from "@loutres/dsh-connectors/contract"
import type { BrowserAttachment } from "./session"

export interface BrowserSubject {
  readonly kind: "bot"
  readonly id: string
  readonly name: string
}

export interface BrowserBotContext {
  readonly subject: BrowserSubject
  readonly settings: ConnectorSettingValues
  readonly files: BotEnvironment
  readonly environment: BotEnvironment
  readonly signal: AbortSignal
}

export interface BrowserCaller {
  readonly sessionId: string
  readonly images: {
    admit(image: ImageInput): Promise<ImageAdmission>
  }
}

export interface BrowserRun extends BrowserBotContext {
  readonly trigger: ConnectorTrigger
  readonly caller?: BrowserCaller
  readonly attachment: BrowserAttachment
  readonly vault?: BotVaultAccess
}

export function botContextOf(context: ConnectorContext): BrowserBotContext {
  const environment = context.capability("bot.environment")
  return {
    subject: { kind: "bot", id: context.target.id, name: context.target.title },
    settings: context.settings,
    files: environment,
    environment,
    signal: context.signal,
  }
}

export function browserRunOf(
  run: ConnectorRun<unknown, BrowserAttachment>,
  needsVault: boolean,
): BrowserRun {
  const caller = run.caller
  const context = botContextOf(run)
  return {
    ...context,
    trigger: run.trigger,
    attachment: run.attachment,
    ...(caller === undefined
      ? {}
      : {
          caller: {
            sessionId: caller.sessionId,
            images: { admit: (image) => caller.admitImage(image) },
          },
        }),
    ...(needsVault ? { vault: run.capability("bot.vault") } : {}),
  }
}
