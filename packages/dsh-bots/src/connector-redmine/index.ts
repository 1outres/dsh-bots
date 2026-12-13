import type { Context } from "@deepseek-ai/cordis"
import z from "@deepseek-ai/schemastery"
import type { Bot } from "@loutres/dsh-bot-core"
import { redmineConnector } from "./host/connector"
import { redmineProvider } from "./host/provider"

export const name = "bot-connector-redmine"

const BOT = "bot"
export const inject = ["bot"]

function botOf(ctx: Context): Bot {
  const bot = ctx.get(BOT) as Bot | undefined
  if (bot === undefined) throw new Error(`the "${BOT}" service is not available; inject it`)
  return bot
}

export const DEFAULT_MAX_UPLOAD_BYTES = 5_242_880
const MAX_UPLOAD_BYTES = 100 * 1024 * 1024

export const DEFAULT_MAX_DOWNLOAD_BYTES = 20 * 1024 * 1024
const MAX_DOWNLOAD_BYTES = 32 * 1024 * 1024

export interface Config {
  uploads: { maxBytes: number }
  downloads: { maxBytes: number }
}

export const Config: z<Config> = z.object({
  uploads: z
    .object({
      maxBytes: z
        .natural()
        .min(1)
        .max(MAX_UPLOAD_BYTES)
        .default(DEFAULT_MAX_UPLOAD_BYTES)
        .description(
          "The largest file redmine_upload_file reads from a bot's environment, in bytes. Redmine's own limit (Administration → Settings → General → Maximum attachment size, 5120 KB by default) still applies.",
        ),
    })
    .description("Attachments the bots upload to Redmine."),
  downloads: z
    .object({
      maxBytes: z
        .natural()
        .min(1)
        .max(MAX_DOWNLOAD_BYTES)
        .default(DEFAULT_MAX_DOWNLOAD_BYTES)
        .description(
          "The largest attachment redmine_get_attachment saves into a bot's environment, in bytes. An attachment above it is not saved.",
        ),
    })
    .description("Attachments the bots download from Redmine."),
}) as z<Config>

export function apply(ctx: Context, config: Config): void {
  const bot = botOf(ctx)
  ctx.effect(() => bot.registerConnectionProvider(redmineProvider()), "redmine: provider")
  ctx.effect(
    () =>
      bot.registerConnector(
        redmineConnector({
          maxUploadBytes: config.uploads.maxBytes,
          maxDownloadBytes: config.downloads.maxBytes,
        }),
      ),
    "redmine: connector",
  )
}
