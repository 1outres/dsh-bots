import type { Bot } from "@1outres/dsh-bot-core"
import type { Context } from "@deepseek-ai/cordis"
import z from "@deepseek-ai/schemastery"
import { createOwnChanges } from "./host/calendar/own"
import { calendarConnector, driveConnector, gmailConnector } from "./host/connectors"
import { DEFAULT_DRIVE_BYTES, driveLimitsOf } from "./host/drive/limits"
import { developmentEndpoints, GOOGLE_ENDPOINTS } from "./host/endpoints"
import { createGoogle, type HttpFetch } from "./host/google"
import { googleProvider } from "./host/provider"

export const name = "bot-connector-google"

const BOT = "bot"
export const inject = ["bot"]

function botOf(ctx: Context): Bot {
  const bot = ctx.get(BOT) as Bot | undefined
  if (bot === undefined) throw new Error(`the "${BOT}" service is not available; inject it`)
  return bot
}

const OWN_CHANGES_MS = 30 * 60_000

export interface Config {
  development: { googleOrigin: string }
  drive: { maxDownloadBytes: number; maxUploadBytes: number }
}

export const Config: z<Config> = z.object({
  development: z
    .object({
      googleOrigin: z
        .string()
        .default("")
        .description(
          "Development and tests only: an origin serving a fake Google (OAuth, userinfo, Gmail and Calendar under Google's own paths). Empty (the default) uses Google itself. Accounts signed in at one are never refreshed at the other.",
        ),
    })
    .description("Development settings; leave them empty in a real deployment."),
  drive: z
    .object({
      maxDownloadBytes: z
        .number()
        .default(DEFAULT_DRIVE_BYTES)
        .description(
          "The largest file Google Drive gives to the tools and to gdrive_save_file, in bytes.",
        ),
      maxUploadBytes: z
        .number()
        .default(DEFAULT_DRIVE_BYTES)
        .description(
          "The largest file gdrive_upload_file and the changing tools send to Google Drive, in bytes.",
        ),
    })
    .description("Limits of the Google Drive connector; each from 1 byte to 1 GiB."),
}) as z<Config>

export function apply(ctx: Context, config: Config): void {
  const origin = config.development.googleOrigin.trim()
  const endpoints = origin === "" ? GOOGLE_ENDPOINTS : developmentEndpoints(origin)
  if (endpoints.development) {
    ctx.logger.warn(`bot-connector-google: using the development Google at ${origin}, not Google`)
  }
  const fetchJson: HttpFetch = (url, init) => fetch(url, init)
  const google = createGoogle(endpoints)
  const own = createOwnChanges(Date.now, OWN_CHANGES_MS)
  const limits = driveLimitsOf(config.drive.maxDownloadBytes, config.drive.maxUploadBytes)
  const bot = botOf(ctx)
  ctx.effect(
    () => bot.registerConnectionProvider(googleProvider(endpoints, fetchJson)),
    "google: provider",
  )
  ctx.effect(() => bot.registerConnector(gmailConnector(google)), "google: gmail connector")
  ctx.effect(
    () => bot.registerConnector(calendarConnector(google, own)),
    "google: calendar connector",
  )
  ctx.effect(() => bot.registerConnector(driveConnector(google, limits)), "google: drive connector")
}
