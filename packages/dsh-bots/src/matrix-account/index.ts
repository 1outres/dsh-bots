import type { Context } from "@deepseek-ai/cordis"
import { forgetDeletedBots, MATRIX_ACCOUNT_DOMAIN, openMatrixHost } from "../matrix"
import { createMatrixAccountChannel } from "./host/channel"

export const name = "bot-matrix-account"
export const inject = ["bot", "storageDomain"]

export async function apply(ctx: Context): Promise<void> {
  const host = await openMatrixHost(ctx, MATRIX_ACCOUNT_DOMAIN, name)
  await forgetDeletedBots(host.tables, (botId) => host.bot.botIds().includes(botId))
  const lifetime = new AbortController()
  ctx.effect(() => () => lifetime.abort(), "bot-matrix-account: logins")
  const channel = createMatrixAccountChannel({
    open: host.open,
    signIn: host.signIn,
    tables: host.tables,
    scheduler: host.scheduler,
    signal: lifetime.signal,
    now: Date.now,
    warn: (message) => ctx.logger.warn(message),
  })
  ctx.effect(() => host.bot.registerChannel(channel), "bot-matrix-account: channel")
}
