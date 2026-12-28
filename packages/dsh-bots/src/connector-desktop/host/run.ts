import type { BotEnvironment, BotVaultAccess } from "@loutres/dsh-bot-core/capabilities"
import type {
  ConnectorContext,
  ConnectorRun,
  ConnectorSettingValues,
  ConnectorTrigger,
  ImageAdmission,
  ImageInput,
} from "@loutres/dsh-connectors/contract"

export interface DesktopSubject {
  readonly kind: "bot"
  readonly id: string
  readonly name: string
}

export interface DesktopBotContext {
  readonly subject: DesktopSubject
  readonly settings: ConnectorSettingValues
  readonly files: BotEnvironment
  readonly environment: BotEnvironment
  readonly signal: AbortSignal
}

export interface DesktopCaller {
  readonly sessionId: string
  readonly images: {
    admit(image: ImageInput): Promise<ImageAdmission>
  }
}

export function botContextOf(context: ConnectorContext): DesktopBotContext {
  const environment = context.capability("bot.environment")
  return {
    subject: { kind: "bot", id: context.target.id, name: context.target.title },
    settings: context.settings,
    files: environment,
    environment,
    signal: context.signal,
  }
}

export function desktopRunOf<Attachment>(
  run: ConnectorRun<unknown, Attachment>,
  needsVault: boolean,
): DesktopBotContext & {
  readonly trigger: ConnectorTrigger
  readonly caller?: DesktopCaller
  readonly attachment: Attachment
  readonly vault?: BotVaultAccess
} {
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
